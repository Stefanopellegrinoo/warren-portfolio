// @vitest-environment node
// odd/tasks/ai-experience.md S4, T7: GET /api/ai/summary. Today's stored summary is returned without a model call;
// otherwise one is generated (rate limited, 60 s overall), stored with `on conflict do nothing` and read back, so two
// tabs end with one row. The decrypted key never reaches a response or a log.
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { NextResponse } from 'next/server'
import { randomBytes } from 'node:crypto'
import { TOO_MANY_REQUESTS } from '@/lib/rate-limit'
import type { StreamEvent } from '@/lib/ai/types'

process.env.AI_KEY_ENCRYPTION_KEY = randomBytes(32).toString('base64')

const mockRequireUser = vi.fn()
vi.mock('@/lib/api-auth', () => ({ requireUser: (...a: unknown[]) => mockRequireUser(...a), isAuthFailure: (r: object) => 'error' in r }))
const mockRateLimit = vi.fn()
vi.mock('@/lib/rate-limit', async importOriginal => ({ ...(await importOriginal<typeof import('@/lib/rate-limit')>()), rateLimit: (...a: unknown[]) => mockRateLimit(...a) }))
const mockConfigured = vi.fn()
vi.mock('@/lib/ai/crypto', async importOriginal => ({ ...(await importOriginal<typeof import('@/lib/ai/crypto')>()), aiConfigured: () => mockConfigured() }))
const mockStreamChat = vi.fn()
vi.mock('@/lib/ai/providers', () => ({ streamChat: (...a: unknown[]) => mockStreamChat(...a) }))
const mockPayload = vi.fn()
vi.mock('@/lib/positions-payload', () => ({ loadPositionsPayload: (...a: unknown[]) => mockPayload(...a) }))

let stored: { provider: string; model: string; api_key_ciphertext: string } | null
let settingsError: unknown
vi.mock('@/lib/supabase-server', () => ({
  createServiceClient: () => ({
    from: (table: string) => {
      const q = { select: () => q, eq: () => q, maybeSingle: () => Promise.resolve(table === 'ai_settings' && settingsError ? { data: null, error: settingsError } : { data: stored, error: null }) }
      return q
    },
  }),
}))

// The session client: the summaries table, with the unique (user_id, day), and the rows the summary reads or writes.
type Row = Record<string, unknown>
let summaries: Row[]
let ops: { table: string; op: string; payload?: unknown; opts?: unknown; filters: [string, unknown][] }[]
let readError: unknown
let upsertError: unknown
const session = {
  from: (table: string) => {
    const filters: [string, unknown][] = []
    const q = {
      select: () => q,
      eq: (c: string, v: unknown) => { filters.push([c, v]); return q },
      maybeSingle: async () => {
        ops.push({ table, op: 'select', filters })
        if (readError) return { data: null, error: readError }
        return { data: summaries.find(r => filters.every(([c, v]) => r[c] === v)) ?? null, error: null }
      },
      insert: async (payload: unknown) => { ops.push({ table, op: 'insert', payload, filters }); return { error: null } },
      upsert: async (payload: Row, opts: unknown) => {
        ops.push({ table, op: 'upsert', payload, opts, filters })
        if (upsertError) return { error: upsertError }
        if (!summaries.some(r => r.user_id === payload.user_id && r.day === payload.day)) summaries.push({ ...payload, created_at: '2026-12-06T15:00:00.000Z' })
        return { error: null }
      },
      then: (res: (v: unknown) => unknown) => Promise.resolve({ data: [], error: null }).then(res),
    }
    return q
  },
}

const { GET } = await import('../route')
const { encryptApiKey } = await import('@/lib/ai/crypto')
const { argentinaDate } = await import('@/lib/utils')

const KEY = 'sk-live-SECRET-key-123'
const TODAY = argentinaDate()
const goSettings = () => ({ provider: 'opencode-go', model: 'kimi-k3', api_key_ciphertext: encryptApiKey(KEY, 'u1') })
const PAYLOAD = { body: { positions: [{ ticker: 'AAPL', market_value: 100, day_change: 1, day_change_pct: 0.01, pnl: 5, pnl_pct: 0.05, current_price: 10 }], onPositions: [], summary: { total_market_value: 100, day_pnl: 1, day_pnl_pct: 0.01, open_pnl: 5, open_pnl_pct: 0.05 } }, cacheable: null }
const reply = (...events: StreamEvent[]) => mockStreamChat.mockImplementation(async function* () { yield* events })
const text = (t: string): StreamEvent => ({ type: 'text', text: t })
const done: StreamEvent = { type: 'done', stopReason: 'end' }
const storedRow = (over: Row = {}) => ({ user_id: 'u1', day: TODAY, text: '- guardado', provider: 'opencode-go', model: 'kimi-k3', created_at: '2026-12-06T09:00:00.000Z', ...over })
let logs: ReturnType<typeof vi.spyOn>[]
const logged = () => JSON.stringify(logs.map(l => l.mock.calls))

beforeEach(() => {
  stored = goSettings()
  settingsError = null
  summaries = []
  ops = []
  readError = null
  upsertError = null
  mockConfigured.mockReset().mockReturnValue(true)
  mockRateLimit.mockReset().mockResolvedValue(true)
  mockRequireUser.mockReset().mockResolvedValue({ supabase: session, user: { id: 'u1' } })
  mockStreamChat.mockReset()
  mockPayload.mockReset().mockResolvedValue(PAYLOAD)
  logs = [vi.spyOn(console, 'log'), vi.spyOn(console, 'info'), vi.spyOn(console, 'warn'), vi.spyOn(console, 'error')].map(s => s.mockImplementation(() => {}))
})
afterEach(() => { vi.useRealTimers(); vi.restoreAllMocks() })

describe('GET /api/ai/summary', () => {
  it('401 without a session: nothing read, no model call', async () => {
    mockRequireUser.mockResolvedValue({ error: NextResponse.json({ error: 'Tu sesión venció. Volvé a ingresar.' }, { status: 401 }) })
    expect((await GET()).status).toBe(401)
    expect(ops).toEqual([])
    expect(mockStreamChat).not.toHaveBeenCalled()
    expect(mockRequireUser.mock.calls.every(a => a.length === 0 || a[0] === undefined)).toBe(true)
  })

  it('503 without the master key, after auth: nothing read', async () => {
    mockConfigured.mockReturnValue(false)
    const res = await GET()
    expect(res.status).toBe(503)
    expect(await res.json()).toEqual({ error: 'El asistente no está configurado.' })
    expect(ops).toEqual([])
    expect(mockStreamChat).not.toHaveBeenCalled()
  })

  it('without settings it is 200 { status: not_set_up }: no read, no model call, no rate-limit hit', async () => {
    stored = null
    const res = await GET()
    expect(res.status).toBe(200)
    expect(await res.json()).toEqual({ status: 'not_set_up' })
    expect(ops).toEqual([])
    expect(mockStreamChat).not.toHaveBeenCalled()
    expect(mockRateLimit).not.toHaveBeenCalled()
  })

  it('a settings read failure is a 500 without the database\'s message', async () => {
    settingsError = { message: 'boom: secret sql detail' }
    const res = await GET()
    expect(res.status).toBe(500)
    expect(JSON.stringify(await res.json())).not.toContain('secret sql')
  })

  it('today\'s stored row is returned as ready without a model call, a rate-limit hit or a write', async () => {
    summaries = [storedRow(), storedRow({ day: '2020-01-01', text: '- viejo' }), storedRow({ user_id: 'u2', text: '- ajeno' })]
    const res = await GET()
    expect(res.status).toBe(200)
    expect(await res.json()).toEqual({ status: 'ready', summary: { day: TODAY, text: '- guardado', provider: 'opencode-go', model: 'kimi-k3', createdAt: '2026-12-06T09:00:00.000Z' } })
    expect(mockStreamChat).not.toHaveBeenCalled()
    expect(mockRateLimit).not.toHaveBeenCalled()
    expect(ops.map(o => o.op)).toEqual(['select'])
    expect(ops[0]).toMatchObject({ table: 'ai_daily_summaries', filters: [['user_id', 'u1'], ['day', TODAY]] })
  })

  it('a read failure is a 500 without the database\'s message, and no model call', async () => {
    readError = { message: 'boom: secret sql detail' }
    const res = await GET()
    expect(res.status).toBe(500)
    expect(JSON.stringify(await res.json())).not.toContain('secret sql')
    expect(mockStreamChat).not.toHaveBeenCalled()
  })

  it('over 10 a minute is a 429 for the generation, with no model call', async () => {
    mockRateLimit.mockResolvedValue(false)
    const res = await GET()
    expect(res.status).toBe(429)
    expect(await res.json()).toEqual({ error: TOO_MANY_REQUESTS })
    expect(mockRateLimit).toHaveBeenCalledWith('rl:ai-summary:u1', 10, 60)
    expect(mockStreamChat).not.toHaveBeenCalled()
  })

  it('generates, stores with on conflict do nothing, re-reads and answers ready', async () => {
    reply(text('- uno\n- dos'), done)
    const res = await GET()
    expect(res.status).toBe(200)
    expect(await res.json()).toEqual({ status: 'ready', summary: { day: TODAY, text: '- uno\n- dos', provider: 'opencode-go', model: 'kimi-k3', createdAt: '2026-12-06T15:00:00.000Z' } })
    expect(mockStreamChat).toHaveBeenCalledTimes(1)
    const up = ops.find(o => o.op === 'upsert')!
    expect(up.table).toBe('ai_daily_summaries')
    expect(up.payload).toEqual({ user_id: 'u1', day: TODAY, text: '- uno\n- dos', provider: 'opencode-go', model: 'kimi-k3' })
    expect(up.opts).toEqual({ onConflict: 'user_id,day', ignoreDuplicates: true })
    // The investor profile read (T10b) is another table: only the summaries' own operations are in order here.
    expect(ops.filter(o => o.table === 'ai_daily_summaries').map(o => o.op)).toEqual(['select', 'upsert', 'select']) // the re-read follows the insert
  })

  it('two requests at once end with one row and the same summary', async () => {
    let n = 0
    mockStreamChat.mockImplementation(async function* () { const i = ++n; await new Promise(r => setTimeout(r, 5)); yield text(`- texto ${i}`); yield done })
    const [a, b] = await Promise.all([GET(), GET()])
    const [ja, jb] = [await a.json(), await b.json()]
    expect(summaries).toHaveLength(1)
    expect(ja.summary.text).toBe(jb.summary.text)
    expect(ja.summary.text).toBe(summaries[0].text)
  })

  it('an empty portfolio is { status: empty }: no model call, nothing stored', async () => {
    mockPayload.mockResolvedValue({ body: { positions: [], onPositions: [], summary: { total_market_value: 0 } }, cacheable: null })
    expect(await (await GET()).json()).toEqual({ status: 'empty' })
    expect(mockStreamChat).not.toHaveBeenCalled()
    expect(ops.filter(o => o.op === 'upsert')).toEqual([])
  })

  it('a provider error is { status: error, message } and nothing is stored', async () => {
    reply({ type: 'error', message: 'Tu clave de API no es válida.' })
    const res = await GET()
    expect(res.status).toBe(200)
    expect(await res.json()).toEqual({ status: 'error', message: 'Tu clave de API no es válida.' })
    expect(summaries).toEqual([])
  })

  it('a text that breaks the output rail is { status: error } and nothing is stored', async () => {
    reply(text('- ```js\nx\n```'), done)
    const body = await (await GET()).json()
    expect(body.status).toBe('error')
    expect(JSON.stringify(body)).not.toContain('```')
    expect(summaries).toEqual([])
  })

  it('a failed store or re-read is { status: error } with a fixed message, never the database\'s', async () => {
    upsertError = { message: 'boom: secret sql detail' }
    reply(text('- uno'), done)
    const body = await (await GET()).json()
    expect(body).toEqual({ status: 'error', message: expect.any(String) })
    expect(JSON.stringify(body)).not.toContain('secret sql')
  })

  it('stores a text over 4000 characters cut to the column\'s limit', async () => {
    reply(text('x'.repeat(4500)), done)
    await GET()
    expect((summaries[0].text as string).length).toBe(4000)
  })

  it('a provider that echoes the key in its error: the key is in no response and no log', async () => {
    reply({ type: 'error', message: `401 invalid key ${KEY}` })
    const res = await GET()
    const body = JSON.stringify(await res.json())
    expect(body).not.toContain(KEY)
    expect(logged()).not.toContain(KEY)
  })

  it('a rate limiter that is down is { status: error } with a fixed log line: no model call, nothing stored, no detail logged', async () => {
    mockRateLimit.mockRejectedValue(new Error(`redis down at ${KEY}`))
    const res = await GET()
    expect(res.status).toBe(200)
    expect(await res.json()).toEqual({ status: 'error', message: 'No pudimos armar el resumen de hoy. Probá de nuevo en un rato.' })
    expect(mockStreamChat).not.toHaveBeenCalled()
    expect(summaries).toEqual([])
    expect(logs[3].mock.calls).toEqual([['[API /ai/summary] rate limiter failed']])
    expect(logged()).not.toContain('redis down')
  })

  it('a failure while generating logs the error\'s name with the fixed line, never its message', async () => {
    for (const make of [() => new TypeError(`fetch failed for ${KEY}`), () => new DOMException(`aborted ${KEY}`, 'AbortError')]) {
      logs[3].mockClear()
      mockStreamChat.mockImplementation(async function* () { throw make() })
      await GET()
      const name = make().name
      expect(logs[3].mock.calls).toEqual([[`[API /ai/summary] generation failed: ${name}`]])
      expect(logged()).not.toContain(KEY)
    }
  })

  it('the day is read once: a clock that crosses midnight during the request stores and prompts the same day', async () => {
    vi.useFakeTimers({ toFake: ['Date'] })
    vi.setSystemTime(new Date('2026-12-03T02:59:30Z')) // 23:59:30 of 2/12 in Argentina
    mockRateLimit.mockImplementation(async () => { vi.setSystemTime(new Date('2026-12-03T03:00:30Z')); return true }) // midnight passes
    reply(text('- uno'), done)
    const body = await (await GET()).json()
    expect(body.summary.day).toBe('2026-12-02')
    expect(ops.find(o => o.op === 'upsert')!.payload).toMatchObject({ day: '2026-12-02' })
    expect(mockPayload).toHaveBeenCalledWith(expect.anything(), 'u1', '2026-12-02')
    const sent = mockStreamChat.mock.calls[0][0].messages[0].content as string
    expect(sent).toContain('"date":"2026-12-02"')
  })

  it('a thrown failure while generating is { status: error } and no log carries the key', async () => {
    mockStreamChat.mockImplementation(async function* () { throw new Error(`socket closed for ${KEY}`) })
    const body = await (await GET()).json()
    expect(body).toEqual({ status: 'error', message: expect.any(String) })
    expect(JSON.stringify(body)).not.toContain(KEY)
    expect(logged()).not.toContain(KEY)
    expect(summaries).toEqual([])
  })

  it('a generation that takes over 60 s is { status: error } and aborts the provider call', async () => {
    vi.useFakeTimers()
    let seen: AbortSignal | undefined
    mockStreamChat.mockImplementation(async function* (o: { signal: AbortSignal }) { seen = o.signal; await new Promise(() => {}) })
    const pending = GET()
    await vi.advanceTimersByTimeAsync(59_000)
    expect(seen?.aborted).toBe(false)
    await vi.advanceTimersByTimeAsync(1_500)
    const body = await (await pending).json()
    expect(body).toEqual({ status: 'error', message: expect.any(String) })
    expect(seen?.aborted).toBe(true)
    expect(summaries).toEqual([])
  })

  it('records the usage of the call once, with no chat', async () => {
    reply(text('- uno'), { type: 'done', stopReason: 'end', usage: { inputTokens: 10, outputTokens: 5 } })
    await GET()
    expect(ops.filter(o => o.table === 'ai_usage')).toEqual([expect.objectContaining({ op: 'insert', payload: expect.objectContaining({ kind: 'answer', chat_id: null, user_id: 'u1' }) })])
  })
})
