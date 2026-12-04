// @vitest-environment node
// odd/tasks/ai-assistant.md S3–S6, "T3/T4 contract": POST /api/ai/chat answers the pre-stream errors as JSON
// (401, 503, 429, 400, 404, 409) in the contract's order, then streams server-sent events from the orchestration.
import { describe, it, expect, vi, beforeEach } from 'vitest'
import { NextRequest, NextResponse } from 'next/server'
import { TOO_MANY_REQUESTS } from '@/lib/rate-limit'

const mockRequireUser = vi.fn()
vi.mock('@/lib/api-auth', () => ({ requireUser: (...a: unknown[]) => mockRequireUser(...a), isAuthFailure: (r: object) => 'error' in r }))
const mockRateLimit = vi.fn()
vi.mock('@/lib/rate-limit', async importOriginal => ({ ...(await importOriginal<typeof import('@/lib/rate-limit')>()), rateLimit: (...a: unknown[]) => mockRateLimit(...a) }))
const mockConfigured = vi.fn()
vi.mock('@/lib/ai/crypto', () => ({ aiConfigured: () => mockConfigured() }))
const mockLoadSettings = vi.fn()
const mockStream = vi.fn()
vi.mock('@/lib/ai/chat', () => ({ loadSettings: (...a: unknown[]) => mockLoadSettings(...a), streamAssistant: (...a: unknown[]) => mockStream(...a) }))

// The session client: only the ownership lookup of the chat.
let chatRow: Record<string, unknown> | null
let chatError: unknown
const lookups: unknown[][] = []
const session = {
  from: (t: string) => {
    lookups.push(['from', t])
    const chain = {
      select: (c: string) => { lookups.push(['select', c]); return chain },
      eq: (c: string, v: unknown) => { lookups.push(['eq', c, v]); return chain },
      maybeSingle: async () => ({ data: chatError ? null : chatRow, error: chatError }),
    }
    return chain
  },
}

const { POST } = await import('../route')

const KEY = 'sk-live-SECRET-key-123'
const CHAT = '3b241101-e2bb-4255-8caf-4136c566a962'
const post = (body: unknown, headers: Record<string, string> = {}) =>
  new NextRequest('http://localhost/api/ai/chat', { method: 'POST', body: typeof body === 'string' ? body : JSON.stringify(body), headers: { 'content-type': 'application/json', ...headers } })
const MESSAGE_ERROR = { error: 'El mensaje debe tener entre 1 y 4000 caracteres.' }
const NOT_FOUND = { error: 'No encontramos ese chat.' }

beforeEach(() => {
  chatRow = { id: CHAT, title: 'Chat viejo' }
  chatError = null
  lookups.length = 0
  mockConfigured.mockReset().mockReturnValue(true)
  mockRateLimit.mockReset().mockResolvedValue(true)
  mockRequireUser.mockReset().mockResolvedValue({ supabase: session, user: { id: 'u1' } })
  mockLoadSettings.mockReset().mockResolvedValue({ provider: 'anthropic', model: 'claude-a', apiKey: KEY })
  mockStream.mockReset().mockImplementation(async function* () {
    yield { type: 'chat', chatId: CHAT, title: 'Hola' }
    yield { type: 'done' }
  })
})

const untouched = () => {
  expect(mockLoadSettings).not.toHaveBeenCalled()
  expect(mockStream).not.toHaveBeenCalled()
}

describe('before the stream', () => {
  it('401 without a session, touching nothing; requireUser is called without agentRead', async () => {
    mockRequireUser.mockResolvedValue({ error: NextResponse.json({ error: 'Tu sesión venció. Volvé a ingresar.' }, { status: 401 }) })
    const res = await POST(post({ message: 'hola' }))
    expect(res.status).toBe(401)
    expect(mockRequireUser.mock.calls.every(a => a.length === 0 || a[0] === undefined)).toBe(true)
    expect(mockRateLimit).not.toHaveBeenCalled()
    untouched()
  })

  it('503 without the master key, after auth, before the rate limit', async () => {
    mockConfigured.mockReturnValue(false)
    const res = await POST(post({ message: 'hola' }))
    expect(res.status).toBe(503)
    expect(await res.json()).toEqual({ error: 'El asistente no está configurado.' })
    expect(mockRateLimit).not.toHaveBeenCalled()
    untouched()
  })

  it('a signed-out request is a 401 even when the assistant is not configured', async () => {
    mockConfigured.mockReturnValue(false)
    mockRequireUser.mockResolvedValue({ error: NextResponse.json({ error: 'x' }, { status: 401 }) })
    expect((await POST(post({ message: 'hola' }))).status).toBe(401)
  })

  it('429 from rl:ai-chat:<id>, 20 per 60 s, with Retry-After, before reading anything', async () => {
    mockRateLimit.mockResolvedValue(false)
    const res = await POST(post({ message: 'hola' }))
    expect(mockRateLimit).toHaveBeenCalledWith('rl:ai-chat:u1', 20, 60)
    expect(res.status).toBe(429)
    expect(res.headers.get('Retry-After')).toBe('60')
    expect(await res.json()).toEqual({ error: TOO_MANY_REQUESTS })
    expect(lookups).toEqual([])
    untouched()
  })

  it.each([
    ['not JSON', '{nope'],
    ['no message', {}],
    ['an empty message', { message: '' }],
    ['a blank message', { message: '   \n ' }],
    ['a message of 4001 characters', { message: 'a'.repeat(4001) }],
    ['a message that is not a string', { message: 42 }],
    ['a body that is not an object', '[]'],
    ['a context without path', { message: 'hola', context: { ticker: 'GGAL' } }],
    ['a context that is not an object', { message: 'hola', context: 'x' }],
    ['a ticker that is not a string', { message: 'hola', context: { path: '/', ticker: 5 } }],
  ])('400 with the message rule for %s', async (_n, body) => {
    const res = await POST(post(body))
    expect(res.status).toBe(400)
    expect(await res.json()).toEqual(MESSAGE_ERROR)
    expect(lookups).toEqual([])
    untouched()
  })

  it('400 for a body over 16 KB, by header and by actual size', async () => {
    const big = JSON.stringify({ message: 'hola', context: { path: 'p'.repeat(17_000) } })
    expect((await POST(post(big))).status).toBe(400)
    const res = await POST(post({ message: 'hola' }, { 'content-length': '20000' }))
    expect(res.status).toBe(400)
    expect(await res.json()).toEqual(MESSAGE_ERROR)
    untouched()
  })

  it('accepts a message of exactly 4000 characters after trimming', async () => {
    const res = await POST(post({ message: `  ${'a'.repeat(4000)}  ` }))
    expect(res.status).toBe(200)
    expect(mockStream.mock.calls[0][0].message).toBe('a'.repeat(4000))
    await res.text()
  })

  it('404 for a malformed chatId without querying, and for any non-string chatId', async () => {
    for (const chatId of ['nope', '123', 7, {}, '']) {
      const res = await POST(post({ chatId, message: 'hola' }))
      expect(res.status).toBe(404)
      expect(await res.json()).toEqual(NOT_FOUND)
    }
    expect(lookups).toEqual([])
    untouched()
  })

  it('404 for an unknown or another user\'s chat (RLS returns no row), looked up with the session client by id and user', async () => {
    chatRow = null
    const res = await POST(post({ chatId: CHAT, message: 'hola' }))
    expect(res.status).toBe(404)
    expect(await res.json()).toEqual(NOT_FOUND)
    expect(lookups).toEqual(expect.arrayContaining([['from', 'ai_chats'], ['eq', 'id', CHAT], ['eq', 'user_id', 'u1']]))
    untouched()
  })

  it('409 without settings, after the chat check', async () => {
    mockLoadSettings.mockResolvedValue(null)
    const res = await POST(post({ message: 'hola' }))
    expect(res.status).toBe(409)
    expect(await res.json()).toEqual({ error: 'Configurá tu proveedor y API key.' })
    expect(mockLoadSettings).toHaveBeenCalledWith('u1')
    expect(mockStream).not.toHaveBeenCalled()

    chatRow = null
    expect((await POST(post({ chatId: CHAT, message: 'hola' }))).status).toBe(404)
  })

  it('a database or decryption failure is a generic 500 that leaks nothing', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {})
    chatError = { message: 'relation "ai_chats" does not exist' }
    let res = await POST(post({ chatId: CHAT, message: 'hola' }))
    expect(res.status).toBe(500)
    expect(await res.text()).not.toContain('relation')
    chatError = null
    mockLoadSettings.mockRejectedValue(new Error(`Unsupported state ${KEY}`))
    res = await POST(post({ message: 'hola' }))
    expect(res.status).toBe(500)
    expect(await res.text()).not.toContain(KEY)
  })
})

describe('the stream', () => {
  it('answers text/event-stream with the no-buffering headers and one `data: <json>` frame per event', async () => {
    mockStream.mockImplementation(async function* () {
      yield { type: 'chat', chatId: CHAT, title: 'Hola' }
      yield { type: 'text', text: 'Hola ñ' }
      yield { type: 'tool', name: 'get_quotes' }
      yield { type: 'alert_proposal', proposalId: 'p1', alert: { ticker: 'GGAL' } }
      yield { type: 'done' }
    })
    const res = await POST(post({ message: 'hola' }))
    expect(res.status).toBe(200)
    expect(res.headers.get('Content-Type')).toBe('text/event-stream; charset=utf-8')
    expect(res.headers.get('Cache-Control')).toBe('no-cache, no-transform')
    expect(res.headers.get('X-Accel-Buffering')).toBe('no')
    expect(await res.text()).toBe(
      [
        { type: 'chat', chatId: CHAT, title: 'Hola' },
        { type: 'text', text: 'Hola ñ' },
        { type: 'tool', name: 'get_quotes' },
        { type: 'alert_proposal', proposalId: 'p1', alert: { ticker: 'GGAL' } },
        { type: 'done' },
      ].map(e => `data: ${JSON.stringify(e)}\n\n`).join(''),
    )
  })

  it('forwards a retract event like any other, in order', async () => {
    const retract = { type: 'retract', message: 'Retiré esta respuesta porque no cumplía las reglas del asistente.' }
    mockStream.mockImplementation(async function* () {
      yield { type: 'text', text: '```' }
      yield retract
      yield { type: 'done' }
    })
    const res = await POST(post({ message: 'hola' }))
    expect(await res.text()).toBe([{ type: 'text', text: '```' }, retract, { type: 'done' }].map(e => `data: ${JSON.stringify(e)}\n\n`).join(''))
  })

  it('hands the orchestration the session client, the user, the trimmed message, the context, the settings and a signal', async () => {
    const context = { path: '/activo/GGAL', ticker: 'GGAL', chartSymbol: 'BCBA:GGAL' }
    await (await POST(post({ message: '  hola  ', context }))).text()
    const o = mockStream.mock.calls[0][0]
    expect(o).toMatchObject({ supabase: session, userId: 'u1', chat: null, message: 'hola', context, settings: { provider: 'anthropic', model: 'claude-a', apiKey: KEY } })
    expect(o.signal).toBeInstanceOf(AbortSignal)
  })

  it('continues an owned chat with its id and title', async () => {
    await (await POST(post({ chatId: CHAT, message: 'hola' }))).text()
    expect(mockStream.mock.calls[0][0].chat).toEqual({ id: CHAT, title: 'Chat viejo' })
  })

  it('a null chatId or context starts a new chat without context', async () => {
    await (await POST(post({ chatId: null, message: 'hola', context: null }))).text()
    expect(mockStream.mock.calls[0][0]).toMatchObject({ chat: null, context: undefined })
  })

  it('an unexpected failure mid-stream is one generic error event and never carries the key', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {})
    mockStream.mockImplementation(async function* () {
      yield { type: 'text', text: 'Hola' }
      throw new Error(`fetch failed with ${KEY}`)
    })
    const body = await (await POST(post({ message: 'hola' }))).text()
    expect(body).not.toContain(KEY)
    expect(body.trim().split('\n\n').at(-1)).toBe(`data: ${JSON.stringify({ type: 'error', message: 'No se pudo completar la operación' })}`)
  })

  it('the key and its ciphertext are in no response', async () => {
    const texts = [await (await POST(post({ message: 'hola' }))).text(), await (await POST(post({ message: '' }))).text()]
    mockLoadSettings.mockResolvedValue(null)
    texts.push(await (await POST(post({ message: 'hola' }))).text())
    for (const t of texts) {
      expect(t).not.toContain(KEY)
      expect(t).not.toContain('api_key')
    }
  })

  it('aborts the orchestration when the client cancels the stream', async () => {
    let signal!: AbortSignal
    let finished = false
    mockStream.mockImplementation(async function* (o: { signal: AbortSignal }) {
      signal = o.signal
      yield { type: 'chat', chatId: CHAT, title: 'Hola' }
      await new Promise(r => o.signal.addEventListener('abort', r))
      finished = true // it keeps running to persist what it has
    })
    const res = await POST(post({ message: 'hola' }))
    const reader = res.body!.getReader()
    await reader.read()
    expect(signal.aborted).toBe(false)
    await reader.cancel()
    expect(signal.aborted).toBe(true)
    await vi.waitFor(() => expect(finished).toBe(true))
  })

  it('aborts the orchestration when the request signal aborts', async () => {
    const ctrl = new AbortController()
    let signal!: AbortSignal
    mockStream.mockImplementation(async function* (o: { signal: AbortSignal }) {
      signal = o.signal
      yield { type: 'chat', chatId: CHAT, title: 'Hola' }
    })
    const req = new NextRequest('http://localhost/api/ai/chat', { method: 'POST', body: JSON.stringify({ message: 'hola' }), signal: ctrl.signal })
    await (await POST(req)).text()
    ctrl.abort()
    expect(signal.aborted).toBe(true)
  })
})
