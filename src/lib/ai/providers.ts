import type { ChatMessage, StopReason, StreamEvent, TokenUsage, ToolCall, ToolDef } from './types'

// Provider registry and one adapter per API family (odd/tasks/ai-assistant.md S2). Adding a provider
// of an existing family is one entry in PROVIDERS. Formats checked against the providers' docs:
// Anthropic Messages streaming + tool use, OpenAI chat completions streaming, opencode.ai/docs/go.
// Nothing here puts the API key in a message, error or log.

export interface Provider {
  id: string
  label: string
  api: 'anthropic' | 'openai'
  baseUrl: string
  modelsUrl: string
  note?: string
  /** Extra headers on every request to this provider. */
  headers?: Record<string, string>
  /** Header that carries the chat id, for providers that ask for a stable session id. */
  sessionHeader?: string
  /** GET endpoint of the plan's live usage meters (GET /api/ai/plan); only providers with a plan have one. */
  planUsageUrl?: string
}

export const PROVIDERS: Provider[] = [
  {
    id: 'anthropic',
    label: 'Claude (Anthropic)',
    api: 'anthropic',
    baseUrl: 'https://api.anthropic.com/v1',
    modelsUrl: 'https://api.anthropic.com/v1/models',
  },
  {
    id: 'opencode-go',
    label: 'OpenCode Go',
    api: 'openai',
    baseUrl: 'https://opencode.ai/inference/go/openai/v1',
    modelsUrl: 'https://opencode.ai/inference/go/v1/models',
    note: 'OpenCode Go está pensado para agentes de código y OpenCode monitorea el uso.',
    // OpenCode asks other clients for their own user agent and a stable session id per conversation.
    headers: { 'User-Agent': 'warren/1.0' },
    sessionHeader: 'x-opencode-session',
    planUsageUrl: 'https://opencode.ai/inference/go/v1/usage',
  },
]

export const getProvider = (id: string): Provider | undefined => PROVIDERS.find(p => p.id === id)

const UNKNOWN_PROVIDER = 'Proveedor desconocido.'
const NETWORK_ERROR = 'No se pudo conectar con el proveedor.'
const INVALID_RESPONSE = 'El proveedor devolvió una respuesta inválida.'
const CUT_OFF = 'La respuesta del proveedor se cortó.'
const STREAM_ERROR = 'El proveedor respondió con un error.'
const TIMEOUT_ERROR = 'El proveedor tardó demasiado en responder. Probá de nuevo.'
const DEFAULT_MAX_TOKENS = 4096
/** Longest the provider may stay silent (no response, no body chunk) before the call is abandoned. */
const IDLE_TIMEOUT_MS = 60_000
const ANTHROPIC_VERSION = '2023-06-01'

function httpMessage(status: number): string {
  if (status === 401 || status === 403) return 'La API key no es válida o no tiene permiso.'
  if (status === 429) return 'El proveedor limitó el uso (429). Probá en unos minutos.'
  return `El proveedor respondió con un error (${status}).`
}

/** Thrown by listModels; `message` is safe to show the user. */
export class ProviderError extends Error {
  constructor(message: string, readonly status?: number) {
    super(message)
  }
}

// ---- SSE ----

/** The `data:` payload of each event of a text/event-stream body, in order. */
async function* sseData(body: ReadableStream<Uint8Array>): AsyncGenerator<string> {
  const reader = body.getReader()
  const decoder = new TextDecoder()
  let buffer = ''
  let data: string[] = []
  const line = (l: string) => {
    if (l.startsWith('data:')) data.push(l.slice(5).replace(/^ /, ''))
  }
  try {
    for (;;) {
      const { done, value } = await reader.read()
      buffer += decoder.decode(value, { stream: !done })
      const lines = buffer.split(/\r\n|\n|\r/)
      buffer = done ? '' : lines.pop()!
      for (const l of lines) {
        if (l === '') {
          if (data.length) yield data.join('\n')
          data = []
        } else line(l)
      }
      if (done) break
    }
    if (data.length) yield data.join('\n')
  } finally {
    reader.cancel().catch(() => {})
  }
}

function parseInput(json: string): { ok: true; input: unknown } | { ok: false } {
  if (!json.trim()) return { ok: true, input: {} }
  try {
    return { ok: true, input: JSON.parse(json) }
  } catch {
    return { ok: false }
  }
}

const isObject = (v: unknown): v is object => typeof v === 'object' && v !== null

/** A token count the provider sent, or undefined when it is missing or not a count. */
const count = (v: unknown): number | undefined => (typeof v === 'number' && Number.isInteger(v) && v >= 0 ? v : undefined)
/** The usage of a call, or undefined when the provider reported neither side; a missing side counts as 0. */
const usageOf = (input: unknown, output: unknown): TokenUsage | undefined => {
  const i = count(input), o = count(output)
  return i === undefined && o === undefined ? undefined : { inputTokens: i ?? 0, outputTokens: o ?? 0 }
}

/** A dollar amount the provider sent: a finite number in [0, 1e6), else undefined (strings, negatives, NaN, Infinity and
 *  amounts ai_usage's numeric(12,6) cannot store are ignored, so a bad cost never loses the call's token row). */
const money = (v: unknown): number | undefined => (typeof v === 'number' && Number.isFinite(v) && v >= 0 && v < 1e6 ? v : undefined)

// Only the fields of the stream events the adapters read; anything else is ignored.
interface AnthropicEvent {
  type?: string
  index?: number
  content_block?: { type?: string; id?: string; name?: string }
  delta?: { type?: string; text?: string; partial_json?: string; stop_reason?: string }
  message?: { usage?: { input_tokens?: unknown } }
  usage?: { output_tokens?: unknown }
}
interface ModelEntry {
  id: string
  type?: string
  name?: string
  display_name?: string
}
interface OpenAIChunk {
  error?: unknown
  usage?: { prompt_tokens?: unknown; completion_tokens?: unknown; cost?: unknown; opencode?: { list_cost?: unknown } | null } | null
  choices?: {
    delta?: { content?: unknown; tool_calls?: { index: number; id?: string; function?: { name?: string; arguments?: string } }[] }
    finish_reason?: string | null
  }[]
}

// ---- Anthropic Messages ----

type AnthropicMessage = { role: 'user' | 'assistant'; content: string | Record<string, unknown>[] }

function anthropicMessages(messages: ChatMessage[]): AnthropicMessage[] {
  const out: AnthropicMessage[] = []
  for (const m of messages) {
    if (m.role === 'user') out.push({ role: 'user', content: m.content })
    else if (m.role === 'assistant') {
      // Anthropic rejects an assistant turn with empty content; it is dropped. Consecutive user turns are fine:
      // the Messages API combines them (platform.claude.com/docs/en/api/messages/create).
      const text = m.content.trim() ? m.content : ''
      if (!m.toolCalls?.length) {
        if (text) out.push({ role: 'assistant', content: text })
      } else {
        const blocks: Record<string, unknown>[] = text ? [{ type: 'text', text }] : []
        for (const c of m.toolCalls) blocks.push({ type: 'tool_use', id: c.id, name: c.name, input: c.input })
        out.push({ role: 'assistant', content: blocks })
      }
    } else {
      // Every tool_result answering one assistant turn goes in a single user message.
      const block = { type: 'tool_result', tool_use_id: m.toolCallId, content: m.content }
      const last = out[out.length - 1]
      if (last?.role === 'user' && Array.isArray(last.content) && last.content.every(b => b.type === 'tool_result')) last.content.push(block)
      else out.push({ role: 'user', content: [block] })
    }
  }
  return out
}

const ANTHROPIC_STOP: Record<string, StopReason> = { end_turn: 'end', tool_use: 'tool_use', max_tokens: 'max_tokens' }

async function* anthropicEvents(body: ReadableStream<Uint8Array>): AsyncGenerator<StreamEvent> {
  const blocks = new Map<number, { id: string; name: string; json: string }>()
  let inputTokens: unknown
  for await (const data of sseData(body)) {
    let e: AnthropicEvent
    try {
      const parsed: unknown = JSON.parse(data)
      if (!isObject(parsed)) continue
      e = parsed
    } catch {
      continue
    }
    const index = e.index ?? -1
    if (e.type === 'error') return yield { type: 'error', message: STREAM_ERROR }
    if (e.type === 'message_start') inputTokens = e.message?.usage?.input_tokens
    else if (e.type === 'content_block_start' && e.content_block?.type === 'tool_use') {
      blocks.set(index, { id: e.content_block.id ?? '', name: e.content_block.name ?? '', json: '' })
    } else if (e.type === 'content_block_delta') {
      if (e.delta?.type === 'text_delta' && e.delta.text) yield { type: 'text', text: e.delta.text }
      else if (e.delta?.type === 'input_json_delta') {
        const b = blocks.get(index)
        if (b) b.json += e.delta.partial_json ?? ''
      }
    } else if (e.type === 'content_block_stop') {
      const b = blocks.get(index)
      if (!b) continue
      blocks.delete(index)
      const parsed = parseInput(b.json)
      if (!parsed.ok) return yield { type: 'error', message: INVALID_RESPONSE }
      yield { type: 'tool_call', call: { id: b.id, name: b.name, input: parsed.input } }
    } else if (e.type === 'message_delta' && e.delta?.stop_reason) {
      const usage = usageOf(inputTokens, e.usage?.output_tokens)
      return yield { type: 'done', stopReason: ANTHROPIC_STOP[e.delta.stop_reason] ?? 'other', ...(usage ? { usage } : {}) }
    }
  }
  yield { type: 'error', message: CUT_OFF }
}

// ---- OpenAI-compatible chat completions ----

function openaiMessages(system: string, messages: ChatMessage[]): Record<string, unknown>[] {
  const out: Record<string, unknown>[] = [{ role: 'system', content: system }]
  for (const m of messages) {
    if (m.role === 'user') out.push({ role: 'user', content: m.content })
    else if (m.role === 'tool') out.push({ role: 'tool', tool_call_id: m.toolCallId, content: m.content })
    else if (!m.toolCalls?.length) out.push({ role: 'assistant', content: m.content })
    else {
      out.push({
        role: 'assistant',
        content: m.content || null,
        tool_calls: m.toolCalls.map(c => ({ id: c.id, type: 'function', function: { name: c.name, arguments: JSON.stringify(c.input ?? {}) } })),
      })
    }
  }
  return out
}

const OPENAI_STOP: Record<string, StopReason> = { stop: 'end', tool_calls: 'tool_use', length: 'max_tokens' }

async function* openaiEvents(body: ReadableStream<Uint8Array>): AsyncGenerator<StreamEvent> {
  const calls = new Map<number, { id: string; name: string; args: string }>()
  // `done` waits for [DONE] or the end of the body: with stream_options.include_usage the usage chunk comes after finish_reason.
  let stopReason: StopReason | undefined
  let usage: TokenUsage | undefined
  for await (const data of sseData(body)) {
    if (data.trim() === '[DONE]') break
    let chunk: OpenAIChunk
    try {
      const parsed: unknown = JSON.parse(data)
      if (!isObject(parsed)) continue
      chunk = parsed
    } catch {
      continue
    }
    // An error after the answer finished (stop reason seen) is ignored: the answer stands, `done` follows.
    if (chunk.error) {
      if (stopReason !== undefined) break
      return yield { type: 'error', message: STREAM_ERROR }
    }
    if (isObject(chunk.usage)) {
      const u = usageOf(chunk.usage.prompt_tokens, chunk.usage.completion_tokens)
      if (u) {
        // OpenCode Go reports dollars on the same chunk: usage.cost (charged) and usage.opencode.list_cost (list price).
        const costUsd = money(chunk.usage.cost)
        const listCostUsd = money(isObject(chunk.usage.opencode) ? chunk.usage.opencode.list_cost : undefined)
        usage = { ...u, ...(costUsd === undefined ? {} : { costUsd }), ...(listCostUsd === undefined ? {} : { listCostUsd }) }
      }
    }
    const choice = chunk.choices?.[0] // a usage chunk has empty choices
    if (!choice) continue
    const delta = choice.delta ?? {}
    if (typeof delta.content === 'string' && delta.content) yield { type: 'text', text: delta.content }
    for (const f of delta.tool_calls ?? []) {
      const c = calls.get(f.index) ?? { id: '', name: '', args: '' }
      if (f.id) c.id = f.id
      if (f.function?.name) c.name = f.function.name
      c.args += f.function?.arguments ?? ''
      calls.set(f.index, c)
    }
    if (choice.finish_reason && stopReason === undefined) { // the first finish_reason settles the turn; a repeat emits nothing
      for (const [, c] of [...calls].sort((a, b) => a[0] - b[0])) {
        const parsed = parseInput(c.args)
        if (!parsed.ok) return yield { type: 'error', message: INVALID_RESPONSE }
        const call: ToolCall = { id: c.id, name: c.name, input: parsed.input }
        yield { type: 'tool_call', call }
      }
      // Some compatible backends (OpenCode Go) end a tool-calling turn with finish_reason 'stop': the calls win, except a cut-off.
      stopReason = calls.size && choice.finish_reason !== 'length' ? 'tool_use' : (OPENAI_STOP[choice.finish_reason] ?? 'other')
    }
  }
  if (stopReason === undefined) return yield { type: 'error', message: CUT_OFF }
  yield { type: 'done', stopReason, ...(usage ? { usage } : {}) }
}

// ---- public API ----

export interface StreamChatOptions {
  providerId: string
  apiKey: string
  model: string
  system: string
  messages: ChatMessage[]
  tools: ToolDef[]
  sessionId: string
  signal?: AbortSignal
  maxTokens?: number
  /** Idle timeout: how long the provider may stay silent. Re-armed on every body chunk. Default IDLE_TIMEOUT_MS. */
  timeoutMs?: number
}

function streamRequest(p: Provider, o: StreamChatOptions): { url: string; headers: Record<string, string>; body: unknown } {
  const extra = { ...p.headers, ...(p.sessionHeader ? { [p.sessionHeader]: o.sessionId } : {}) }
  if (p.api === 'anthropic') {
    return {
      url: `${p.baseUrl}/messages`,
      headers: { 'x-api-key': o.apiKey, 'anthropic-version': ANTHROPIC_VERSION, 'content-type': 'application/json', ...extra },
      body: {
        model: o.model,
        max_tokens: o.maxTokens ?? DEFAULT_MAX_TOKENS,
        system: o.system,
        messages: anthropicMessages(o.messages),
        ...(o.tools.length ? { tools: o.tools.map(t => ({ name: t.name, description: t.description, input_schema: t.inputSchema })) } : {}),
        stream: true,
      },
    }
  }
  return {
    url: `${p.baseUrl}/chat/completions`,
    headers: { Authorization: `Bearer ${o.apiKey}`, 'content-type': 'application/json', ...extra },
    body: {
      model: o.model,
      messages: openaiMessages(o.system, o.messages),
      ...(o.tools.length ? { tools: o.tools.map(t => ({ type: 'function', function: { name: t.name, description: t.description, parameters: t.inputSchema } })) } : {}),
      max_tokens: o.maxTokens ?? DEFAULT_MAX_TOKENS,
      stream: true,
      stream_options: { include_usage: true },
    },
  }
}

/** Text and tool calls as they arrive, then exactly one `done` or `error` (types.ts). Never throws. */
export async function* streamChat(o: StreamChatOptions): AsyncGenerator<StreamEvent> {
  const p = getProvider(o.providerId)
  if (!p) return yield { type: 'error', message: UNKNOWN_PROVIDER }
  const { url, headers, body } = streamRequest(p, o)
  // One controller follows the caller's signal; the idle timer aborts it too.
  const ctrl = new AbortController()
  const onAbort = () => ctrl.abort()
  if (o.signal?.aborted) ctrl.abort()
  else o.signal?.addEventListener('abort', onAbort, { once: true })
  let timedOut = false
  let timer: ReturnType<typeof setTimeout> | undefined
  let guardBody: TransformStreamDefaultController<Uint8Array> | undefined
  const arm = () => {
    clearTimeout(timer)
    timer = setTimeout(() => {
      timedOut = true
      ctrl.abort()
      guardBody?.error(new Error('idle timeout')) // a body that ignores the signal must not hang the reader
    }, o.timeoutMs ?? IDLE_TIMEOUT_MS)
  }
  try {
    arm()
    let res: Response
    try {
      res = await fetch(url, { method: 'POST', headers, body: JSON.stringify(body), signal: ctrl.signal })
    } catch {
      return yield { type: 'error', message: timedOut ? TIMEOUT_ERROR : NETWORK_ERROR }
    }
    if (!res.ok) {
      res.body?.cancel().catch(() => {}) // the provider's body may echo the key: never read it
      return yield { type: 'error', status: res.status, message: httpMessage(res.status) }
    }
    if (!res.body) return yield { type: 'error', message: NETWORK_ERROR }
    // Every chunk re-arms the timer: a long but steady stream never times out. The readable side buffers without
    // limit, so a slow consumer's backpressure never stalls the transform: the timer measures the network only.
    // ponytail: per request the buffer is bounded by max_tokens; the ceiling is many concurrent slow clients holding
    // theirs in memory. Upgrade: a bounded buffer that errors past a cap.
    const stream = res.body.pipeThrough(new TransformStream<Uint8Array, Uint8Array>({
      start: c => { guardBody = c },
      transform: (chunk, c) => { arm(); c.enqueue(chunk) },
      flush: () => clearTimeout(timer), // the body is complete: only the consumer is left, and it is not the provider's silence
    }, undefined, { highWaterMark: Infinity }))
    try {
      yield* p.api === 'anthropic' ? anthropicEvents(stream) : openaiEvents(stream)
    } catch {
      yield { type: 'error', message: timedOut ? TIMEOUT_ERROR : NETWORK_ERROR }
    }
  } finally {
    clearTimeout(timer)
    o.signal?.removeEventListener('abort', onAbort)
  }
}

/** The models the key can use. Throws ProviderError with a user-facing Spanish message. */
export async function listModels(o: { providerId: string; apiKey: string; signal?: AbortSignal }): Promise<{ id: string; name: string }[]> {
  const p = getProvider(o.providerId)
  if (!p) throw new ProviderError(UNKNOWN_PROVIDER)
  const anthropic = p.api === 'anthropic'
  const url = anthropic ? `${p.modelsUrl}?limit=1000` : p.modelsUrl
  const headers = anthropic ? { 'x-api-key': o.apiKey, 'anthropic-version': ANTHROPIC_VERSION, ...p.headers } : { Authorization: `Bearer ${o.apiKey}`, ...p.headers }
  let res: Response
  try {
    res = await fetch(url, { headers, signal: o.signal })
  } catch {
    throw new ProviderError(NETWORK_ERROR)
  }
  if (!res.ok) {
    res.body?.cancel().catch(() => {})
    throw new ProviderError(httpMessage(res.status), res.status)
  }
  let body: unknown
  try {
    body = await res.json()
  } catch {
    throw new ProviderError(INVALID_RESPONSE)
  }
  const list = isObject(body) ? (body as { data?: unknown }).data : undefined
  if (!Array.isArray(list)) throw new ProviderError(INVALID_RESPONSE)
  return list
    // OpenCode lists embedding and decision models too: only chat ones can answer here.
    .filter((m: unknown): m is ModelEntry => isObject(m) && typeof (m as ModelEntry).id === 'string' && (anthropic || (m as ModelEntry).type === undefined || (m as ModelEntry).type === 'chat'))
    .map(m => ({ id: m.id, name: (anthropic ? m.display_name : m.name) ?? m.id }))
}
