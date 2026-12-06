// @vitest-environment node
// odd/tasks/ai-assistant.md S2: one registry, one adapter per API family (Anthropic Messages, OpenAI-compatible
// chat completions), a provider-neutral stream (types.ts) and Spanish errors that never carry the API key.
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { PROVIDERS, getProvider, streamChat, listModels } from '../providers'
import type { ChatMessage, StreamEvent, ToolDef } from '../types'

const KEY = 'sk-test-SECRET-key-123'
const fetchMock = vi.fn()
beforeEach(() => {
  fetchMock.mockReset()
  vi.stubGlobal('fetch', fetchMock)
})
afterEach(() => vi.unstubAllGlobals())

// The body is cut in 7-byte chunks so lines and JSON are split mid-way, as a network does.
function sseResponse(text: string, status = 200): Response {
  const bytes = new TextEncoder().encode(text)
  const stream = new ReadableStream<Uint8Array>({
    start(c) {
      for (let i = 0; i < bytes.length; i += 7) c.enqueue(bytes.slice(i, i + 7))
      c.close()
    },
  })
  return new Response(stream, { status, headers: { 'content-type': 'text/event-stream' } })
}
const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status })

async function collect(it: AsyncIterable<StreamEvent>): Promise<StreamEvent[]> {
  const out: StreamEvent[] = []
  for await (const e of it) out.push(e)
  return out
}

const TOOLS: ToolDef[] = [{ name: 'get_positions', description: 'Lista posiciones', inputSchema: { type: 'object', properties: { x: { type: 'string' } } } }]
const HISTORY: ChatMessage[] = [
  { role: 'user', content: 'Qué tengo?' },
  { role: 'assistant', content: 'Miro.', toolCalls: [{ id: 'c1', name: 'get_positions', input: { x: 'a' } }, { id: 'c2', name: 'get_quotes', input: {} }] },
  { role: 'tool', toolCallId: 'c1', name: 'get_positions', content: '[1]' },
  { role: 'tool', toolCallId: 'c2', name: 'get_quotes', content: '[2]' },
  { role: 'user', content: 'Gracias' },
]
const base = { apiKey: KEY, model: 'm-1', system: 'Sos Warren.', messages: [{ role: 'user', content: 'hola' }] as ChatMessage[], tools: TOOLS, sessionId: 'chat-9' }
const requestOf = () => {
  const [url, init] = fetchMock.mock.calls[0] as [string, RequestInit]
  return { url, init, headers: init.headers as Record<string, string>, body: JSON.parse(init.body as string) }
}
const ev = (name: string, data: unknown) => `event: ${name}\ndata: ${JSON.stringify(data)}\n\n`

describe('registry', () => {
  it('ships anthropic and opencode-go with their endpoints', () => {
    expect(PROVIDERS.map(p => p.id)).toEqual(['anthropic', 'opencode-go'])
    expect(getProvider('anthropic')).toMatchObject({ label: 'Claude (Anthropic)', api: 'anthropic', baseUrl: 'https://api.anthropic.com/v1', modelsUrl: 'https://api.anthropic.com/v1/models' })
    expect(getProvider('opencode-go')).toMatchObject({
      label: 'OpenCode Go', api: 'openai', baseUrl: 'https://opencode.ai/inference/go/openai/v1', modelsUrl: 'https://opencode.ai/inference/go/v1/models',
      note: 'OpenCode Go está pensado para agentes de código y OpenCode monitorea el uso.',
    })
  })
  it('only opencode-go has a plan usage endpoint (S9)', () => {
    expect(getProvider('opencode-go')?.planUsageUrl).toBe('https://opencode.ai/inference/go/v1/usage')
    expect(getProvider('anthropic')).not.toHaveProperty('planUsageUrl')
  })
  it('an unknown id is undefined, and streamChat / listModels refuse it without calling out', async () => {
    expect(getProvider('nope')).toBeUndefined()
    expect(await collect(streamChat({ ...base, providerId: 'nope' }))).toEqual([{ type: 'error', message: 'Proveedor desconocido.' }])
    await expect(listModels({ providerId: 'nope', apiKey: KEY })).rejects.toThrow('Proveedor desconocido.')
    expect(fetchMock).not.toHaveBeenCalled()
  })
})

describe('anthropic stream', () => {
  const run = (messages: ChatMessage[] = base.messages, extra: object = {}) => collect(streamChat({ ...base, providerId: 'anthropic', messages, ...extra }))

  it('POSTs /messages with the exact headers and body; converts tool calls and merges tool results', async () => {
    fetchMock.mockResolvedValue(sseResponse(ev('message_delta', { type: 'message_delta', delta: { stop_reason: 'end_turn' } })))
    await run(HISTORY, { maxTokens: 777 })
    const { url, init, headers, body } = requestOf()
    expect(url).toBe('https://api.anthropic.com/v1/messages')
    expect(init.method).toBe('POST')
    expect(headers).toEqual({ 'x-api-key': KEY, 'anthropic-version': '2023-06-01', 'content-type': 'application/json' })
    expect(body).toEqual({
      model: 'm-1', max_tokens: 777, system: 'Sos Warren.', stream: true,
      tools: [{ name: 'get_positions', description: 'Lista posiciones', input_schema: TOOLS[0].inputSchema }],
      messages: [
        { role: 'user', content: 'Qué tengo?' },
        { role: 'assistant', content: [
          { type: 'text', text: 'Miro.' },
          { type: 'tool_use', id: 'c1', name: 'get_positions', input: { x: 'a' } },
          { type: 'tool_use', id: 'c2', name: 'get_quotes', input: {} },
        ] },
        { role: 'user', content: [{ type: 'tool_result', tool_use_id: 'c1', content: '[1]' }, { type: 'tool_result', tool_use_id: 'c2', content: '[2]' }] },
        { role: 'user', content: 'Gracias' },
      ],
    })
  })

  it('defaults max_tokens, sends no tools key when there are none, and omits empty assistant text', async () => {
    fetchMock.mockResolvedValue(sseResponse(ev('message_delta', { delta: { stop_reason: 'end_turn' } })))
    await run([{ role: 'assistant', content: '', toolCalls: [{ id: 'c1', name: 't', input: {} }] }], { tools: [] })
    const { body } = requestOf()
    expect(body.max_tokens).toBe(4096)
    expect(body.tools).toBeUndefined()
    expect(body.messages[0].content).toEqual([{ type: 'tool_use', id: 'c1', name: 't', input: {} }])
  })

  it('drops assistant turns with no text and no tool calls (Anthropic rejects empty content); the API merges the user turns around them', async () => {
    fetchMock.mockResolvedValue(sseResponse(ev('message_delta', { delta: { stop_reason: 'end_turn' } })))
    await run([
      { role: 'user', content: 'Uno' },
      { role: 'assistant', content: '' },
      { role: 'user', content: 'Dos' },
      { role: 'assistant', content: '  \n' },
      { role: 'user', content: 'Tres' },
      { role: 'assistant', content: 'Con texto' },
      { role: 'assistant', content: '', toolCalls: [{ id: 'c1', name: 't', input: {} }] },
    ])
    expect(requestOf().body.messages).toEqual([
      { role: 'user', content: 'Uno' },
      { role: 'user', content: 'Dos' },
      { role: 'user', content: 'Tres' },
      { role: 'assistant', content: 'Con texto' },
      { role: 'assistant', content: [{ type: 'tool_use', id: 'c1', name: 't', input: {} }] },
    ])
  })

  it('gives fetch a signal that follows the caller\'s abort signal', async () => {
    // Like a real fetch body: it errors when the request's signal aborts.
    fetchMock.mockImplementation(async (_u: string, init: RequestInit) => new Response(new ReadableStream<Uint8Array>({
      start(c) { init.signal?.addEventListener('abort', () => c.error(new Error('aborted')), { once: true }) },
    })))
    const ctl = new AbortController()
    const pending = run(base.messages, { signal: ctl.signal })
    await new Promise(r => setTimeout(r, 5))
    const sent = requestOf().init.signal as AbortSignal
    expect(sent.aborted).toBe(false)
    ctl.abort()
    expect(sent.aborted).toBe(true)
    expect(await pending).toEqual([{ type: 'error', message: 'No se pudo conectar con el proveedor.' }])
  })

  it('passes an already-aborted caller signal on as aborted', async () => {
    fetchMock.mockImplementation((_u: string, init: RequestInit) => init.signal?.aborted ? Promise.reject(new DOMException('aborted', 'AbortError')) : Promise.resolve(new Response('')))
    const ctl = new AbortController()
    ctl.abort()
    expect(await run(base.messages, { signal: ctl.signal })).toEqual([{ type: 'error', message: 'No se pudo conectar con el proveedor.' }])
    expect(requestOf().init.signal?.aborted).toBe(true)
  })

  it('streams text deltas then done(end)', async () => {
    fetchMock.mockResolvedValue(sseResponse(
      ev('message_start', { type: 'message_start', message: {} }) +
      ev('content_block_start', { type: 'content_block_start', index: 0, content_block: { type: 'text', text: '' } }) +
      ev('ping', { type: 'ping' }) +
      ev('content_block_delta', { type: 'content_block_delta', index: 0, delta: { type: 'text_delta', text: 'Ho' } }) +
      ev('content_block_delta', { type: 'content_block_delta', index: 0, delta: { type: 'text_delta', text: 'la' } }) +
      ev('content_block_stop', { type: 'content_block_stop', index: 0 }) +
      ev('message_delta', { type: 'message_delta', delta: { stop_reason: 'end_turn' } }) +
      ev('message_stop', { type: 'message_stop' }),
    ))
    expect(await run()).toEqual([{ type: 'text', text: 'Ho' }, { type: 'text', text: 'la' }, { type: 'done', stopReason: 'end' }])
  })

  it('done carries the usage: input tokens from message_start, output tokens from message_delta (S8)', async () => {
    fetchMock.mockResolvedValue(sseResponse(
      ev('message_start', { type: 'message_start', message: { usage: { input_tokens: 25, output_tokens: 1 } } }) +
      ev('content_block_delta', { type: 'content_block_delta', index: 0, delta: { type: 'text_delta', text: 'Hola' } }) +
      ev('message_delta', { type: 'message_delta', delta: { stop_reason: 'end_turn' }, usage: { output_tokens: 42 } }) +
      ev('message_stop', { type: 'message_stop' }),
    ))
    expect(await run()).toEqual([{ type: 'text', text: 'Hola' }, { type: 'done', stopReason: 'end', usage: { inputTokens: 25, outputTokens: 42 } }])
  })

  it('done carries the usage on a tool_use stop too', async () => {
    fetchMock.mockResolvedValue(sseResponse(
      ev('message_start', { type: 'message_start', message: { usage: { input_tokens: 7 } } }) +
      ev('message_delta', { type: 'message_delta', delta: { stop_reason: 'tool_use' }, usage: { output_tokens: 3 } }),
    ))
    expect(await run()).toEqual([{ type: 'done', stopReason: 'tool_use', usage: { inputTokens: 7, outputTokens: 3 } }])
  })

  it('done has no usage key when the provider sent none', async () => {
    fetchMock.mockResolvedValue(sseResponse(ev('message_delta', { type: 'message_delta', delta: { stop_reason: 'end_turn' } })))
    const [done] = await run()
    expect(done).toStrictEqual({ type: 'done', stopReason: 'end' })
  })

  it('usage with only one side counts the missing side as 0', async () => {
    fetchMock.mockResolvedValue(sseResponse(ev('message_delta', { type: 'message_delta', delta: { stop_reason: 'end_turn' }, usage: { output_tokens: 9 } })))
    expect(await run()).toEqual([{ type: 'done', stopReason: 'end', usage: { inputTokens: 0, outputTokens: 9 } }])
  })

  it('accumulates fragmented input_json_delta and emits the tool call at block stop', async () => {
    fetchMock.mockResolvedValue(sseResponse(
      ev('content_block_start', { type: 'content_block_start', index: 1, content_block: { type: 'tool_use', id: 'toolu_1', name: 'get_positions', input: {} } }) +
      ev('content_block_delta', { type: 'content_block_delta', index: 1, delta: { type: 'input_json_delta', partial_json: '' } }) +
      ev('content_block_delta', { type: 'content_block_delta', index: 1, delta: { type: 'input_json_delta', partial_json: '{"x": "G' } }) +
      ev('content_block_delta', { type: 'content_block_delta', index: 1, delta: { type: 'input_json_delta', partial_json: 'GAL", "n": 5}' } }) +
      ev('content_block_stop', { type: 'content_block_stop', index: 1 }) +
      ev('content_block_start', { type: 'content_block_start', index: 2, content_block: { type: 'tool_use', id: 'toolu_2', name: 'get_quotes', input: {} } }) +
      ev('content_block_stop', { type: 'content_block_stop', index: 2 }) +
      ev('message_delta', { type: 'message_delta', delta: { stop_reason: 'tool_use' } }),
    ))
    expect(await run()).toEqual([
      { type: 'tool_call', call: { id: 'toolu_1', name: 'get_positions', input: { x: 'GGAL', n: 5 } } },
      { type: 'tool_call', call: { id: 'toolu_2', name: 'get_quotes', input: {} } },
      { type: 'done', stopReason: 'tool_use' },
    ])
  })

  it.each([['end_turn', 'end'], ['tool_use', 'tool_use'], ['max_tokens', 'max_tokens'], ['refusal', 'other'], ['stop_sequence', 'other']])('stop_reason %s is %s', async (raw, mapped) => {
    fetchMock.mockResolvedValue(sseResponse(ev('message_delta', { type: 'message_delta', delta: { stop_reason: raw } })))
    expect(await run()).toEqual([{ type: 'done', stopReason: mapped }])
  })

  it('an error event in the stream is one error event', async () => {
    fetchMock.mockResolvedValue(sseResponse(
      ev('content_block_delta', { type: 'content_block_delta', index: 0, delta: { type: 'text_delta', text: 'a' } }) +
      ev('error', { type: 'error', error: { type: 'overloaded_error', message: 'Overloaded' } }),
    ))
    const events = await run()
    expect(events).toEqual([{ type: 'text', text: 'a' }, { type: 'error', message: 'El proveedor respondió con un error.' }])
  })

  it('a stream that ends without a stop reason is one error', async () => {
    fetchMock.mockResolvedValue(sseResponse(ev('content_block_delta', { type: 'content_block_delta', index: 0, delta: { type: 'text_delta', text: 'a' } })))
    const events = await run()
    expect(events.filter(e => e.type === 'error')).toEqual([{ type: 'error', message: 'La respuesta del proveedor se cortó.' }])
    expect(events.some(e => e.type === 'done')).toBe(false)
  })

  it('invalid tool-call JSON is one error and no tool call', async () => {
    fetchMock.mockResolvedValue(sseResponse(
      ev('content_block_start', { type: 'content_block_start', index: 0, content_block: { type: 'tool_use', id: 't', name: 'n', input: {} } }) +
      ev('content_block_delta', { type: 'content_block_delta', index: 0, delta: { type: 'input_json_delta', partial_json: '{"x": ' } }) +
      ev('content_block_stop', { type: 'content_block_stop', index: 0 }),
    ))
    expect(await run()).toEqual([{ type: 'error', message: 'El proveedor devolvió una respuesta inválida.' }])
  })
})

describe('openai-compatible stream (opencode-go)', () => {
  const run = (messages: ChatMessage[] = base.messages, extra: object = {}) => collect(streamChat({ ...base, providerId: 'opencode-go', messages, ...extra }))
  const chunk = (delta: object, finish: string | null = null) => `data: ${JSON.stringify({ choices: [{ index: 0, delta, finish_reason: finish }] })}\n\n`

  it('POSTs /chat/completions with Bearer, the OpenCode user agent and session; system first; tool messages one by one', async () => {
    fetchMock.mockResolvedValue(sseResponse(chunk({}, 'stop') + 'data: [DONE]\n\n'))
    await run(HISTORY)
    const { url, init, headers, body } = requestOf()
    expect(url).toBe('https://opencode.ai/inference/go/openai/v1/chat/completions')
    expect(init.method).toBe('POST')
    expect(headers).toEqual({ Authorization: `Bearer ${KEY}`, 'content-type': 'application/json', 'User-Agent': 'warren/1.0', 'x-opencode-session': 'chat-9' })
    expect(body).toEqual({
      model: 'm-1', stream: true, stream_options: { include_usage: true }, max_tokens: 4096,
      tools: [{ type: 'function', function: { name: 'get_positions', description: 'Lista posiciones', parameters: TOOLS[0].inputSchema } }],
      messages: [
        { role: 'system', content: 'Sos Warren.' },
        { role: 'user', content: 'Qué tengo?' },
        { role: 'assistant', content: 'Miro.', tool_calls: [
          { id: 'c1', type: 'function', function: { name: 'get_positions', arguments: '{"x":"a"}' } },
          { id: 'c2', type: 'function', function: { name: 'get_quotes', arguments: '{}' } },
        ] },
        { role: 'tool', tool_call_id: 'c1', content: '[1]' },
        { role: 'tool', tool_call_id: 'c2', content: '[2]' },
        { role: 'user', content: 'Gracias' },
      ],
    })
  })

  it('sends max_tokens 4096 by default, the asked value when given, no tools key without tools, and null content for a tool-only assistant turn', async () => {
    fetchMock.mockResolvedValue(sseResponse(chunk({}, 'stop') + 'data: [DONE]\n\n'))
    await run([{ role: 'user', content: 'hola' }], { tools: [] })
    expect(requestOf().body.max_tokens).toBe(4096)
    fetchMock.mockClear()
    fetchMock.mockResolvedValue(sseResponse(chunk({}, 'stop') + 'data: [DONE]\n\n'))
    await run([{ role: 'assistant', content: '', toolCalls: [{ id: 'c1', name: 't', input: {} }] }], { tools: [], maxTokens: 300 })
    const { body } = requestOf()
    expect(body.max_tokens).toBe(300)
    expect(body.tools).toBeUndefined()
    expect(body.messages[1].content).toBeNull()
  })

  it('streams text deltas and ends at finish_reason stop', async () => {
    fetchMock.mockResolvedValue(sseResponse(
      chunk({ role: 'assistant', content: '' }) + chunk({ content: 'Ho' }) + ': keepalive\n\n' + chunk({ content: 'la' }) + chunk({}, 'stop') + 'data: [DONE]\n\n',
    ))
    expect(await run()).toEqual([{ type: 'text', text: 'Ho' }, { type: 'text', text: 'la' }, { type: 'done', stopReason: 'end' }])
  })

  it('accumulates tool_calls fragments by index and emits them at finish_reason', async () => {
    fetchMock.mockResolvedValue(sseResponse(
      chunk({ tool_calls: [{ index: 0, id: 'call_a', type: 'function', function: { name: 'get_positions', arguments: '' } }] }) +
      chunk({ tool_calls: [{ index: 0, function: { arguments: '{"x": "GG' } }] }) +
      chunk({ tool_calls: [{ index: 1, id: 'call_b', type: 'function', function: { name: 'get_quotes', arguments: '{}' } }] }) +
      chunk({ tool_calls: [{ index: 0, function: { arguments: 'AL"}' } }] }) +
      chunk({}, 'tool_calls') + 'data: [DONE]\n\n',
    ))
    expect(await run()).toEqual([
      { type: 'tool_call', call: { id: 'call_a', name: 'get_positions', input: { x: 'GGAL' } } },
      { type: 'tool_call', call: { id: 'call_b', name: 'get_quotes', input: {} } },
      { type: 'done', stopReason: 'tool_use' },
    ])
  })

  it.each(['stop', 'content_filter', 'tool_calls'])('tool calls accumulated in the turn end with tool_use even when finish_reason is %s (OpenCode Go sends stop)', async finish => {
    fetchMock.mockResolvedValue(sseResponse(
      chunk({ tool_calls: [{ index: 0, id: 'call_a', function: { name: 'get_positions', arguments: '{}' } }] }) + chunk({}, finish) + 'data: [DONE]\n\n',
    ))
    expect(await run()).toEqual([
      { type: 'tool_call', call: { id: 'call_a', name: 'get_positions', input: {} } },
      { type: 'done', stopReason: 'tool_use' },
    ])
  })

  it('finish_reason length stays max_tokens even with tool calls accumulated', async () => {
    fetchMock.mockResolvedValue(sseResponse(chunk({ tool_calls: [{ index: 0, id: 'a', function: { name: 'n', arguments: '{}' } }] }) + chunk({}, 'length')))
    const events = await run()
    expect(events.at(-1)).toEqual({ type: 'done', stopReason: 'max_tokens' })
  })

  it('a text-only stop is still end', async () => {
    fetchMock.mockResolvedValue(sseResponse(chunk({ content: 'Hola' }) + chunk({}, 'stop') + 'data: [DONE]\n\n'))
    expect(await run()).toEqual([{ type: 'text', text: 'Hola' }, { type: 'done', stopReason: 'end' }])
  })

  it.each([['stop', 'end'], ['tool_calls', 'tool_use'], ['length', 'max_tokens'], ['content_filter', 'other']])('finish_reason %s is %s', async (raw, mapped) => {
    fetchMock.mockResolvedValue(sseResponse(chunk({}, raw) + 'data: [DONE]\n\n'))
    expect(await run()).toEqual([{ type: 'done', stopReason: mapped }])
  })

  it('a usage chunk with empty choices before [DONE] puts the usage on done (S8)', async () => {
    const usage = (u: object) => `data: ${JSON.stringify({ choices: [], usage: u })}\n\n`
    fetchMock.mockResolvedValue(sseResponse(
      chunk({ content: 'Hola' }) + chunk({}, 'stop') + usage({ prompt_tokens: 30, completion_tokens: 12, total_tokens: 42 }) + 'data: [DONE]\n\n',
    ))
    expect(await run()).toEqual([{ type: 'text', text: 'Hola' }, { type: 'done', stopReason: 'end', usage: { inputTokens: 30, outputTokens: 12 } }])
  })

  it('usage in the finish chunk itself is read, and a stream that ends without [DONE] still ends with done', async () => {
    fetchMock.mockResolvedValue(sseResponse(`data: ${JSON.stringify({ choices: [{ delta: {}, finish_reason: 'length' }], usage: { prompt_tokens: 5, completion_tokens: 6 } })}\n\n`))
    expect(await run()).toEqual([{ type: 'done', stopReason: 'max_tokens', usage: { inputTokens: 5, outputTokens: 6 } }])
  })

  it('tool calls, their order and the tool_use stop reason survive the usage chunk coming last', async () => {
    fetchMock.mockResolvedValue(sseResponse(
      chunk({ tool_calls: [{ index: 0, id: 'call_a', function: { name: 'get_positions', arguments: '{}' } }] }) + chunk({}, 'stop') +
      `data: ${JSON.stringify({ choices: [], usage: { prompt_tokens: 1, completion_tokens: 2 } })}\n\n` + 'data: [DONE]\n\n',
    ))
    expect(await run()).toEqual([
      { type: 'tool_call', call: { id: 'call_a', name: 'get_positions', input: {} } },
      { type: 'done', stopReason: 'tool_use', usage: { inputTokens: 1, outputTokens: 2 } },
    ])
  })

  it('done has no usage key when the provider sent none', async () => {
    fetchMock.mockResolvedValue(sseResponse(chunk({ content: 'a' }) + chunk({}, 'stop') + 'data: [DONE]\n\n'))
    expect((await run()).at(-1)).toStrictEqual({ type: 'done', stopReason: 'end' })
  })

  describe('cost on the usage chunk (S9)', () => {
    const withUsage = (usage: object) => sseResponse(chunk({ content: 'Hola' }) + chunk({}, 'stop') + `data: ${JSON.stringify({ choices: [], usage })}\n\n` + 'data: [DONE]\n\n')
    const tokens = { prompt_tokens: 30, completion_tokens: 12 }
    const doneOf = async () => (await run()).at(-1)

    it('usage.cost is costUsd and usage.opencode.list_cost is listCostUsd', async () => {
      fetchMock.mockResolvedValue(withUsage({ ...tokens, cost: 0, opencode: { list_cost: 0.0123, allowance: 0.5 } }))
      expect(await doneOf()).toEqual({ type: 'done', stopReason: 'end', usage: { inputTokens: 30, outputTokens: 12, costUsd: 0, listCostUsd: 0.0123 } })
    })

    it('each cost is read on its own', async () => {
      fetchMock.mockResolvedValue(withUsage({ ...tokens, cost: 0.5 }))
      expect(await doneOf()).toEqual({ type: 'done', stopReason: 'end', usage: { inputTokens: 30, outputTokens: 12, costUsd: 0.5 } })
      fetchMock.mockResolvedValue(withUsage({ ...tokens, opencode: { list_cost: 2 } }))
      expect(await doneOf()).toEqual({ type: 'done', stopReason: 'end', usage: { inputTokens: 30, outputTokens: 12, listCostUsd: 2 } })
    })

    it.each([
      ['a string', '0.5'], ['a negative number', -0.01], ['null', null], ['an object', {}], ['a boolean', true],
      // numeric(12,6) stores < 1e6: a bigger cost would fail the whole ai_usage insert and lose the token counts too
      ['too big for numeric(12,6)', 1e6],
    ])('a cost that is %s is ignored and its key is omitted', async (_, bad) => {
      fetchMock.mockResolvedValue(withUsage({ ...tokens, cost: bad, opencode: { list_cost: bad } }))
      expect(await doneOf()).toStrictEqual({ type: 'done', stopReason: 'end', usage: { inputTokens: 30, outputTokens: 12 } })
    })

    it('NaN and Infinity (the JSON of which is null, or a string) are ignored too', async () => {
      // JSON cannot carry NaN or Infinity; a provider that writes them as strings is covered above. 1e999 parses to Infinity.
      fetchMock.mockResolvedValue(sseResponse(chunk({}, 'stop') + `data: {"choices":[],"usage":{"prompt_tokens":1,"completion_tokens":2,"cost":1e999,"opencode":{"list_cost":-1e999}}}\n\n` + 'data: [DONE]\n\n'))
      expect(await doneOf()).toStrictEqual({ type: 'done', stopReason: 'end', usage: { inputTokens: 1, outputTokens: 2 } })
    })

    it('a malformed opencode block is ignored', async () => {
      fetchMock.mockResolvedValue(withUsage({ ...tokens, cost: 1, opencode: 'x' }))
      expect(await doneOf()).toEqual({ type: 'done', stopReason: 'end', usage: { inputTokens: 30, outputTokens: 12, costUsd: 1 } })
    })

    it('a cost without token counts is not a usage (nothing to record)', async () => {
      fetchMock.mockResolvedValue(withUsage({ cost: 1 }))
      expect(await doneOf()).toStrictEqual({ type: 'done', stopReason: 'end' })
    })
  })

  it('the Anthropic stream never carries a cost', async () => {
    fetchMock.mockResolvedValue(sseResponse(
      ev('message_start', { type: 'message_start', message: { usage: { input_tokens: 4, cost: 1 } } }) +
      ev('message_delta', { type: 'message_delta', delta: { stop_reason: 'end_turn' }, usage: { output_tokens: 2, cost: 1 } }),
    ))
    const done = (await collect(streamChat({ ...base, providerId: 'anthropic' }))).at(-1)
    expect(done).toStrictEqual({ type: 'done', stopReason: 'end', usage: { inputTokens: 4, outputTokens: 2 } })
  })

  it('invalid tool-call JSON is still one error, even with a usage chunk after it', async () => {
    fetchMock.mockResolvedValue(sseResponse(
      chunk({ tool_calls: [{ index: 0, id: 'a', function: { name: 'n', arguments: '{"x"' } }] }) + chunk({}, 'tool_calls') +
      `data: ${JSON.stringify({ choices: [], usage: { prompt_tokens: 1, completion_tokens: 2 } })}\n\n` + 'data: [DONE]\n\n',
    ))
    expect(await run()).toEqual([{ type: 'error', message: 'El proveedor devolvió una respuesta inválida.' }])
  })

  describe('after the first finish_reason', () => {
    const call = (index: number, id: string) => chunk({ tool_calls: [{ index, id, function: { name: 'get_positions', arguments: '{}' } }] })
    const usageChunk = `data: ${JSON.stringify({ choices: [], usage: { prompt_tokens: 3, completion_tokens: 4 } })}\n\n`

    it('a repeated finish_reason does not emit the tool calls again: each call once, the first stop reason wins', async () => {
      fetchMock.mockResolvedValue(sseResponse(call(0, 'call_a') + call(1, 'call_b') + chunk({}, 'tool_calls') + chunk({}, 'stop') + chunk({}, 'length') + 'data: [DONE]\n\n'))
      expect(await run()).toEqual([
        { type: 'tool_call', call: { id: 'call_a', name: 'get_positions', input: {} } },
        { type: 'tool_call', call: { id: 'call_b', name: 'get_positions', input: {} } },
        { type: 'done', stopReason: 'tool_use' },
      ])
    })

    it('a usage chunk that carries a finish_reason emits each tool call once and keeps its usage', async () => {
      const usageWithFinish = `data: ${JSON.stringify({ choices: [{ delta: {}, finish_reason: 'stop' }], usage: { prompt_tokens: 3, completion_tokens: 4 } })}\n\n`
      fetchMock.mockResolvedValue(sseResponse(call(0, 'call_a') + chunk({}, 'stop') + usageWithFinish + 'data: [DONE]\n\n'))
      expect(await run()).toEqual([
        { type: 'tool_call', call: { id: 'call_a', name: 'get_positions', input: {} } },
        { type: 'done', stopReason: 'tool_use', usage: { inputTokens: 3, outputTokens: 4 } },
      ])
    })

    it('an error chunk after finish_reason does not turn the finished answer into an error: done keeps the stop reason and the usage seen', async () => {
      fetchMock.mockResolvedValue(sseResponse(
        chunk({ content: 'Hola' }) + chunk({}, 'stop') + usageChunk + `data: ${JSON.stringify({ error: { message: 'boom' } })}\n\n` + 'data: [DONE]\n\n',
      ))
      expect(await run()).toEqual([{ type: 'text', text: 'Hola' }, { type: 'done', stopReason: 'end', usage: { inputTokens: 3, outputTokens: 4 } }])
    })

    it('an error chunk after finish_reason keeps the tool calls already emitted and the tool_use stop', async () => {
      fetchMock.mockResolvedValue(sseResponse(call(0, 'call_a') + chunk({}, 'tool_calls') + `data: ${JSON.stringify({ error: { message: 'boom' } })}\n\n`))
      expect(await run()).toEqual([
        { type: 'tool_call', call: { id: 'call_a', name: 'get_positions', input: {} } },
        { type: 'done', stopReason: 'tool_use' },
      ])
    })

    it('an error chunk BEFORE any finish_reason is still the one error', async () => {
      fetchMock.mockResolvedValue(sseResponse(chunk({ content: 'a' }) + `data: ${JSON.stringify({ error: { message: 'boom' } })}\n\n`))
      const events = await run()
      expect(events.at(-1)).toMatchObject({ type: 'error' })
      expect(events.some(e => e.type === 'done')).toBe(false)
    })
  })

  it('a stream cut before any finish_reason is one error', async () => {
    fetchMock.mockResolvedValue(sseResponse(chunk({ content: 'a' })))
    expect(await run()).toEqual([{ type: 'text', text: 'a' }, { type: 'error', message: 'La respuesta del proveedor se cortó.' }])
  })

  it('invalid tool-call JSON is one error and no tool call', async () => {
    fetchMock.mockResolvedValue(sseResponse(chunk({ tool_calls: [{ index: 0, id: 'a', function: { name: 'n', arguments: '{"x"' } }] }) + chunk({}, 'tool_calls')))
    expect(await run()).toEqual([{ type: 'error', message: 'El proveedor devolvió una respuesta inválida.' }])
  })
})

describe('headers per provider', () => {
  it('anthropic sends no OpenCode headers; a non-OpenCode openai provider would not either', async () => {
    fetchMock.mockResolvedValue(sseResponse(ev('message_delta', { delta: { stop_reason: 'end_turn' } })))
    await collect(streamChat({ ...base, providerId: 'anthropic' }))
    expect(requestOf().headers).not.toHaveProperty('User-Agent')
    expect(requestOf().headers).not.toHaveProperty('x-opencode-session')
  })
})

describe.each([['anthropic'], ['opencode-go']])('HTTP and network errors (%s)', providerId => {
  const run = () => collect(streamChat({ ...base, providerId }))

  it.each([
    [401, 'La API key no es válida o no tiene permiso.'],
    [403, 'La API key no es válida o no tiene permiso.'],
    [429, 'El proveedor limitó el uso (429). Probá en unos minutos.'],
    [500, 'El proveedor respondió con un error (500).'],
    [400, 'El proveedor respondió con un error (400).'],
  ])('status %i is exactly one error event', async (status, message) => {
    // The provider echoes the key in its body: it must never reach the message.
    fetchMock.mockResolvedValue(new Response(JSON.stringify({ error: { message: `bad key ${KEY}` } }), { status }))
    const events = await run()
    expect(events).toEqual([{ type: 'error', status, message }])
    expect(JSON.stringify(events)).not.toContain(KEY)
  })

  it('a network failure is one error event without the key or the cause', async () => {
    fetchMock.mockRejectedValue(new TypeError(`fetch failed for ${KEY}`))
    const events = await run()
    expect(events).toEqual([{ type: 'error', message: 'No se pudo conectar con el proveedor.' }])
    expect(JSON.stringify(events)).not.toContain(KEY)
  })

  it('a connection that drops mid-stream is one error event', async () => {
    const stream = new ReadableStream<Uint8Array>({ start(c) { c.error(new Error('reset')) } })
    fetchMock.mockResolvedValue(new Response(stream, { status: 200 }))
    expect(await run()).toEqual([{ type: 'error', message: 'No se pudo conectar con el proveedor.' }])
  })

  it('never logs the key', async () => {
    const spies = [vi.spyOn(console, 'error'), vi.spyOn(console, 'warn'), vi.spyOn(console, 'log')].map(s => s.mockImplementation(() => {}))
    fetchMock.mockRejectedValue(new Error(KEY))
    await run()
    fetchMock.mockResolvedValue(new Response('x', { status: 401 }))
    await run()
    for (const s of spies) expect(JSON.stringify(s.mock.calls)).not.toContain(KEY)
    vi.restoreAllMocks()
  })
})

describe('idle timeout', () => {
  const TIMEOUT = { type: 'error', message: 'El proveedor tardó demasiado en responder. Probá de nuevo.' }
  const openai = (extra: object = {}) => collect(streamChat({ ...base, providerId: 'opencode-go', ...extra }))
  const chunk = (delta: object, finish: string | null = null) => `data: ${JSON.stringify({ choices: [{ index: 0, delta, finish_reason: finish }] })}\n\n`
  const sleep = (ms: number) => new Promise(r => setTimeout(r, ms))
  /** Like a real fetch body: errors when the request's signal aborts. */
  const bodyOn = (init: RequestInit, start: (c: ReadableStreamDefaultController<Uint8Array>) => void | Promise<void>) =>
    new ReadableStream<Uint8Array>({
      start(c) {
        init.signal?.addEventListener('abort', () => c.error(new Error('aborted')), { once: true })
        return start(c)
      },
    })
  const enc = (s: string) => new TextEncoder().encode(s)

  it('a fetch that never answers ends with the timeout message and aborts the request', async () => {
    let signal: AbortSignal | undefined
    fetchMock.mockImplementation((_u: string, init: RequestInit) => new Promise((_res, rej) => {
      signal = init.signal as AbortSignal
      signal.addEventListener('abort', () => rej(new DOMException('aborted', 'AbortError')))
    }))
    expect(await openai({ timeoutMs: 30 })).toEqual([TIMEOUT])
    expect(signal?.aborted).toBe(true)
  })

  it('a body that sends one chunk and stalls: the text arrives, then the timeout message and nothing else', async () => {
    fetchMock.mockImplementation(async (_u: string, init: RequestInit) => new Response(bodyOn(init, c => { c.enqueue(enc(chunk({ content: 'Hola' }))) })))
    expect(await openai({ timeoutMs: 30 })).toEqual([{ type: 'text', text: 'Hola' }, TIMEOUT])
  })

  it('the anthropic family times out the same way', async () => {
    fetchMock.mockImplementation(async (_u: string, init: RequestInit) => new Response(bodyOn(init, () => {})))
    expect(await collect(streamChat({ ...base, providerId: 'anthropic', timeoutMs: 30 }))).toEqual([TIMEOUT])
  })

  it('a steady stream longer than timeoutMs does not time out: each chunk re-arms the timer', async () => {
    fetchMock.mockImplementation(async (_u: string, init: RequestInit) => new Response(bodyOn(init, async c => {
      for (const w of ['a', 'b', 'c', 'd', 'e']) {
        c.enqueue(enc(chunk({ content: w })))
        await sleep(25)
      }
      c.enqueue(enc(chunk({}, 'stop') + 'data: [DONE]\n\n'))
      c.close()
    })))
    const events = await openai({ timeoutMs: 60 }) // 5 × 25 ms = 125 ms in total
    expect(events.map(e => e.type)).toEqual(['text', 'text', 'text', 'text', 'text', 'done'])
  })

  it('a slow consumer does not time out a body that already delivered everything: backpressure is not idle time', async () => {
    fetchMock.mockImplementation(async (_u: string, init: RequestInit) => new Response(bodyOn(init, c => {
      for (const w of ['a', 'b', 'c']) c.enqueue(enc(chunk({ content: w })))
      c.enqueue(enc(chunk({}, 'stop') + 'data: [DONE]\n\n'))
      c.close()
    })))
    const events: { type: string }[] = []
    for await (const e of streamChat({ ...base, providerId: 'opencode-go', timeoutMs: 30 })) {
      events.push(e)
      if (events.length === 1) await sleep(120) // far longer than timeoutMs, with the whole body already sent
    }
    expect(events.map(e => e.type)).toEqual(['text', 'text', 'text', 'done'])
  })

  it('does not time out an answer that finishes in time, and leaves no pending timer', async () => {
    vi.useFakeTimers()
    try {
      fetchMock.mockResolvedValue(sseResponse(chunk({ content: 'x' }) + chunk({}, 'stop') + 'data: [DONE]\n\n'))
      const events = await openai()
      expect(events.at(-1)).toEqual({ type: 'done', stopReason: 'end' })
      expect(vi.getTimerCount()).toBe(0)
    } finally {
      vi.useRealTimers()
    }
  })

  it('the caller\'s own abort is still a plain network error, not the timeout, and its listener is gone', async () => {
    const ctrl = new AbortController()
    fetchMock.mockImplementation((_u: string, init: RequestInit) => new Promise((_res, rej) => {
      init.signal?.addEventListener('abort', () => rej(new DOMException('aborted', 'AbortError')))
    }))
    const add = vi.spyOn(ctrl.signal, 'addEventListener')
    const remove = vi.spyOn(ctrl.signal, 'removeEventListener')
    const pending = openai({ signal: ctrl.signal, timeoutMs: 5000 })
    await sleep(5)
    ctrl.abort()
    expect(await pending).toEqual([{ type: 'error', message: 'No se pudo conectar con el proveedor.' }])
    const added = add.mock.calls.filter(([type]) => type === 'abort').map(([, fn]) => fn)
    expect(added).toHaveLength(1)
    expect(remove.mock.calls.filter(([type]) => type === 'abort').map(([, fn]) => fn)).toContain(added[0])
  })

  it('a finished answer also removes the caller\'s abort listener', async () => {
    const ctrl = new AbortController()
    const add = vi.spyOn(ctrl.signal, 'addEventListener')
    const remove = vi.spyOn(ctrl.signal, 'removeEventListener')
    fetchMock.mockResolvedValue(sseResponse(chunk({ content: 'x' }) + chunk({}, 'stop') + 'data: [DONE]\n\n'))
    await openai({ signal: ctrl.signal })
    const added = add.mock.calls.filter(([type]) => type === 'abort').map(([, fn]) => fn)
    expect(added).toHaveLength(1)
    expect(remove.mock.calls.filter(([type]) => type === 'abort').map(([, fn]) => fn)).toContain(added[0])
  })
})

describe('listModels', () => {
  it('anthropic: GETs the models URL with its headers and maps display_name', async () => {
    fetchMock.mockResolvedValue(json({ data: [{ id: 'claude-a', display_name: 'Claude A', type: 'model' }, { id: 'claude-b', type: 'model' }] }))
    const ctl = new AbortController()
    const models = await listModels({ providerId: 'anthropic', apiKey: KEY, signal: ctl.signal })
    expect(models).toEqual([{ id: 'claude-a', name: 'Claude A' }, { id: 'claude-b', name: 'claude-b' }])
    const [url, init] = fetchMock.mock.calls[0] as [string, RequestInit]
    expect(url).toBe('https://api.anthropic.com/v1/models?limit=1000')
    expect(init.method ?? 'GET').toBe('GET')
    expect(init.headers).toEqual({ 'x-api-key': KEY, 'anthropic-version': '2023-06-01' })
    expect(init.signal).toBe(ctl.signal)
  })

  it('opencode-go: Bearer and user agent, only chat models', async () => {
    fetchMock.mockResolvedValue(json({ object: 'list', data: [
      { id: 'kimi-k3', name: 'Kimi K3', type: 'chat' }, { id: 'text-embedding-3-small', name: 'Emb', type: 'embedding' },
      { id: 'jev-1.14', type: 'decision' }, { id: 'no-type' },
    ] }))
    expect(await listModels({ providerId: 'opencode-go', apiKey: KEY })).toEqual([{ id: 'kimi-k3', name: 'Kimi K3' }, { id: 'no-type', name: 'no-type' }])
    const [url, init] = fetchMock.mock.calls[0] as [string, RequestInit]
    expect(url).toBe('https://opencode.ai/inference/go/v1/models')
    expect(init.headers).toEqual({ Authorization: `Bearer ${KEY}`, 'User-Agent': 'warren/1.0' })
  })

  it.each([[401, 'La API key no es válida o no tiene permiso.'], [429, 'El proveedor limitó el uso (429). Probá en unos minutos.'], [503, 'El proveedor respondió con un error (503).']])('status %i throws the Spanish message, without the key', async (status, message) => {
    fetchMock.mockResolvedValue(new Response(`echo ${KEY}`, { status }))
    const err = await listModels({ providerId: 'anthropic', apiKey: KEY }).catch(e => e)
    expect(err).toBeInstanceOf(Error)
    expect(err.message).toBe(message)
    expect(err.status).toBe(status)
    expect(String(err.message)).not.toContain(KEY)
  })

  it('a network failure throws without the key', async () => {
    fetchMock.mockRejectedValue(new Error(KEY))
    const err = await listModels({ providerId: 'opencode-go', apiKey: KEY }).catch(e => e)
    expect(err.message).toBe('No se pudo conectar con el proveedor.')
  })

  it('a body that is not a model list throws', async () => {
    fetchMock.mockResolvedValue(json({ nope: true }))
    await expect(listModels({ providerId: 'anthropic', apiKey: KEY })).rejects.toThrow('El proveedor devolvió una respuesta inválida.')
  })
})
