// @vitest-environment node
// odd/tasks/ai-experience.md S11, T9b: GET and POST /api/ai/asset-analysis. GET only reads: the stored analysis for the
// current balance (as_of), or none (with the previous one when only an older balance is stored); it never generates.
// POST generates (rate limited 5 a minute, 60 s overall), stores with `on conflict do nothing` and reads back. The
// decrypted key never reaches a response or a log.
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { NextRequest, NextResponse } from 'next/server'
import { randomBytes } from 'node:crypto'
import { TOO_MANY_REQUESTS } from '@/lib/rate-limit'
import { METRICS } from '@/lib/fundamentals/catalog'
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
vi.mock('@/lib/positions-payload', () => ({ loadPositionsPayload: async () => ({ body: { positions: [], onPositions: [], summary: { total_market_value: 0 } }, cacheable: null }) }))
const mockPage = vi.fn()
const mockStatements = vi.fn()
const mockCatalog = vi.fn()
vi.mock('@/lib/on-catalog', async importOriginal => ({ ...(await importOriginal<typeof import('@/lib/on-catalog')>()), loadOnAnalyses: (...a: unknown[]) => mockCatalog(...a) }))
vi.mock('@/lib/fundamentals/service', async importOriginal => ({
  ...(await importOriginal<typeof import('@/lib/fundamentals/service')>()),
  getAssetPage: (...a: unknown[]) => mockPage(...a),
  getAssetStatements: (...a: unknown[]) => mockStatements(...a),
}))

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

// The session client: the analyses table with its unique (user_id, ticker, as_of).
type Row = Record<string, unknown>
let rows: Row[]
let ops: { table: string; op: string; payload?: unknown; opts?: unknown; filters: [string, unknown][] }[]
let readError: unknown
let upsertError: unknown
const session = {
  from: (table: string) => {
    const filters: [string, unknown][] = []
    const matching = () => rows.filter(r => filters.every(([c, v]) => (c.startsWith('lt:') ? String(r[c.slice(3)]) < String(v) : r[c] === v))).sort((a, b) => String(b.as_of).localeCompare(String(a.as_of)))
    const q = {
      select: () => q,
      eq: (c: string, v: unknown) => { filters.push([c, v]); return q },
      order: () => q,
      limit: () => q,
      maybeSingle: async () => {
        ops.push({ table, op: 'select', filters: [...filters] })
        if (readError) return { data: null, error: readError }
        return { data: matching()[0] ?? null, error: null }
      },
      // the "older balances" read: newest first, filtered by `lt`
      lt: (c: string, v: unknown) => { filters.push([`lt:${c}`, v]); return q },
      insert: async (payload: unknown) => { ops.push({ table, op: 'insert', payload, filters }); return { error: null } },
      upsert: async (payload: Row, opts: unknown) => {
        ops.push({ table, op: 'upsert', payload, opts, filters })
        if (upsertError) return { error: upsertError }
        if (!rows.some(r => r.user_id === payload.user_id && r.ticker === payload.ticker && r.as_of === payload.as_of)) rows.push({ ...payload, created_at: '2026-12-06T15:00:00.000Z' })
        return { error: null }
      },
      then: (res: (v: unknown) => unknown) => Promise.resolve({ data: [], error: null }).then(res),
    }
    return q
  },
}

const { GET, POST } = await import('../route')
const { encryptApiKey } = await import('@/lib/ai/crypto')
const { ADVICE_NOTICE } = await import('@/lib/ai/guard')
const { AssetError } = await import('@/lib/fundamentals/service')
const { ANALYSIS_ERROR } = await import('@/lib/ai/asset-analysis')

const KEY = 'sk-live-SECRET-key-123'
const goSettings = () => ({ provider: 'opencode-go', model: 'kimi-k3', api_key_ciphertext: encryptApiKey(KEY, 'u1') })
const page = (asOf: string | null = '2026-06-30', ticker = 'MELI') => ({
  ticker, name: 'MercadoLibre', exchange: 'NASDAQ', price: 1, currency: 'USD', supported: true, listing: null, bymaListing: false, peers: [], sources: {}, profile: null,
  metrics: Object.fromEntries(METRICS.map(d => [d.id, { id: d.id, today: 1, history: { quarterly: [], ttm: [], annual: [] }, since: null, asOf, source: 'tradingview' }])),
})
const ISIN = 'ARYPF0000012'
const onAnalysis = () => ({
  row: {
    isin: ISIN, tickerO: 'YMCJO', tickerD: 'YMCJD', issuer: 'YPF S.A.', currency: 'USD', currencyLabel: 'USD MEP', status: 'ok', price: 101.5,
    ytmPct: 8.1234, mdYears: 3.456, paridadPct: 99.87, currentYieldPct: 8.9, spreadBp: 312.6, nextPayDate: '2027-02-03', nextPayAmountPct: 4.5, maturityDate: '2027-09-01',
  },
  detail: { asOf: '2026-12-05', schedule: [{ date: '2027-02-01', payDate: '2027-02-03', couponPct: 4.5, amortPct: 100, residualBeforePct: 100 }] },
})
const reply = (...events: StreamEvent[]) => mockStreamChat.mockImplementation(async function* () { yield* events })
const text = (t: string): StreamEvent => ({ type: 'text', text: t })
const done: StreamEvent = { type: 'done', stopReason: 'end' }
const row = (over: Row = {}) => ({ user_id: 'u1', ticker: 'MELI', as_of: '2026-06-30', text: '- guardado', provider: 'opencode-go', model: 'kimi-k3', created_at: '2026-12-06T09:00:00.000Z', ...over })
const shown = (r: Row) => ({ ticker: r.ticker, asOf: r.as_of, text: r.text, provider: r.provider, model: r.model, createdAt: r.created_at })
const get = (query = '?ticker=MELI') => GET(new NextRequest(`http://localhost/api/ai/asset-analysis${query}`))
const post = (body: unknown = { ticker: 'MELI' }) =>
  POST(new NextRequest('http://localhost/api/ai/asset-analysis', { method: 'POST', body: typeof body === 'string' ? body : JSON.stringify(body), headers: { 'content-type': 'application/json' } }))
let logs: ReturnType<typeof vi.spyOn>[]
const logged = () => JSON.stringify(logs.map(l => l.mock.calls))
const writes = () => ops.filter(o => o.op === 'upsert' || o.op === 'insert')
const generations = () => ops.filter(o => o.op === 'upsert')

beforeEach(() => {
  stored = goSettings()
  settingsError = null
  rows = []
  ops = []
  readError = null
  upsertError = null
  mockConfigured.mockReset().mockReturnValue(true)
  mockRateLimit.mockReset().mockResolvedValue(true)
  mockRequireUser.mockReset().mockResolvedValue({ supabase: session, user: { id: 'u1' } })
  mockStreamChat.mockReset()
  mockPage.mockReset().mockResolvedValue(page())
  mockStatements.mockReset().mockResolvedValue({ yahoo: null, tradingview: null, sources: {} })
  mockCatalog.mockReset().mockResolvedValue({ analyses: [onAnalysis()], asOf: '2026-12-05', stale: false, prices: { ok: true, quiet: false, fetchedAt: null } })
  logs = [vi.spyOn(console, 'log'), vi.spyOn(console, 'info'), vi.spyOn(console, 'warn'), vi.spyOn(console, 'error')].map(s => s.mockImplementation(() => {}))
})
afterEach(() => { vi.useRealTimers(); vi.restoreAllMocks() })

const unauth = () => mockRequireUser.mockResolvedValue({ error: NextResponse.json({ error: 'Tu sesión venció. Volvé a ingresar.' }, { status: 401 }) })

describe.each([['GET', () => get()], ['POST', () => post()]] as const)('%s: gates', (_name, call) => {
  it('401 without a session: nothing read, no model call', async () => {
    unauth()
    expect((await call()).status).toBe(401)
    expect(ops).toEqual([])
    expect(mockPage).not.toHaveBeenCalled()
    expect(mockStreamChat).not.toHaveBeenCalled()
  })

  it('503 without the master key, after auth: nothing read', async () => {
    mockConfigured.mockReturnValue(false)
    const res = await call()
    expect(res.status).toBe(503)
    expect(await res.json()).toEqual({ error: 'El asistente no está configurado.' })
    expect(ops).toEqual([])
    expect(mockPage).not.toHaveBeenCalled()
  })

  it('a settings read failure is a 500 without the database\'s message', async () => {
    settingsError = { message: 'boom: secret sql detail' }
    const res = await call()
    expect(res.status).toBe(500)
    expect(JSON.stringify(await res.json())).not.toContain('secret sql')
  })
})

describe('GET /api/ai/asset-analysis', () => {
  it('a missing, empty or too long ticker is a 400 and nothing is read', async () => {
    for (const q of ['', '?ticker=', '?ticker=%20', `?ticker=${'A'.repeat(41)}`]) expect((await get(q)).status).toBe(400)
    expect(mockPage).not.toHaveBeenCalled()
    expect(ops).toEqual([])
  })

  it('an unknown ticker is a 400 (invalid) or a 404 (not found) with a fixed message', async () => {
    mockPage.mockRejectedValue(new AssetError('invalid'))
    expect((await get()).status).toBe(400)
    mockPage.mockRejectedValue(new AssetError('not_found'))
    expect((await get()).status).toBe(404)
  })

  it('without settings it is 200 { status: not_set_up }: no read, no model call', async () => {
    stored = null
    const res = await get()
    expect(res.status).toBe(200)
    expect(await res.json()).toEqual({ status: 'not_set_up' })
    expect(ops).toEqual([])
    expect(mockStreamChat).not.toHaveBeenCalled()
  })

  it('an asset without balances is { status: unavailable }', async () => {
    mockPage.mockResolvedValue({ ...page(), metrics: null })
    expect(await (await get()).json()).toEqual({ status: 'unavailable' })
    mockPage.mockResolvedValue(page(null))
    expect(await (await get()).json()).toEqual({ status: 'unavailable' })
    expect(ops).toEqual([])
  })

  it('the stored analysis for the current as_of is ready, with no model call, no generation rate limit and no write', async () => {
    rows = [row(), row({ as_of: '2026-03-31', text: '- viejo' }), row({ user_id: 'u2', text: '- ajeno' }), row({ ticker: 'AAPL', text: '- otra' })]
    const res = await get()
    expect(res.status).toBe(200)
    expect(await res.json()).toEqual({ status: 'ready', analysis: shown(rows[0]) })
    expect(mockStreamChat).not.toHaveBeenCalled()
    expect(writes()).toEqual([])
    expect(ops[0]).toMatchObject({ table: 'ai_asset_analyses', filters: [['user_id', 'u1'], ['ticker', 'MELI'], ['as_of', '2026-06-30']] })
    expect(mockRateLimit.mock.calls.every(c => c[0] !== 'rl:ai-asset-analysis:u1')).toBe(true)
  })

  it('nothing stored is { status: none }: it never generates', async () => {
    const res = await get()
    expect(await res.json()).toEqual({ status: 'none' })
    expect(mockStreamChat).not.toHaveBeenCalled()
    expect(writes()).toEqual([])
  })

  it('only an older balance stored is { status: none, stale: true, previous }, the newest older one', async () => {
    rows = [row({ as_of: '2026-03-31', text: '- viejo' })]
    const body = await (await get()).json()
    expect(body).toEqual({ status: 'none', stale: true, previous: shown(rows[0]) })
    expect(mockStreamChat).not.toHaveBeenCalled()
    expect(ops.map(o => o.op)).toEqual(['select', 'select'])
    expect(ops[1].filters).toEqual([['user_id', 'u1'], ['ticker', 'MELI'], ['lt:as_of', '2026-06-30']])
  })

  it('over 60 reads a minute is a 429', async () => {
    mockRateLimit.mockResolvedValue(false)
    expect((await get()).status).toBe(429)
    expect(mockRateLimit).toHaveBeenCalledWith('rl:ai-asset-analysis-read:u1', 60, 60)
    expect(mockPage).not.toHaveBeenCalled()
    expect(ops).toEqual([])
  })

  it('a rate limiter that is down does not block reading: the stored analysis is returned, one fixed log line, no model call', async () => {
    rows = [row()]
    mockRateLimit.mockRejectedValue(new Error(`redis down at ${KEY}`))
    const res = await get()
    expect(res.status).toBe(200)
    expect(await res.json()).toEqual({ status: 'ready', analysis: shown(rows[0]) })
    expect(logs[3].mock.calls).toEqual([['[API /ai/asset-analysis] rate limiter failed']])
    expect(logged()).not.toContain('redis down')
    expect(mockStreamChat).not.toHaveBeenCalled()
    expect(writes()).toEqual([])
  })

  it('a rate limiter that is down and nothing stored is { status: none }; if the read then fails it is a 500, never the generation message', async () => {
    mockRateLimit.mockRejectedValue(new Error('redis down'))
    expect(await (await get()).json()).toEqual({ status: 'none' })
    readError = { message: 'boom: secret sql detail' }
    const res = await get()
    expect(res.status).toBe(500)
    expect(JSON.stringify(await res.json())).not.toContain('armar el análisis')
    expect(mockStreamChat).not.toHaveBeenCalled()
  })

  it('a read failure is a 500 without the database\'s message', async () => {
    readError = { message: 'boom: secret sql detail' }
    const res = await get()
    expect(res.status).toBe(500)
    expect(JSON.stringify(await res.json())).not.toContain('secret sql')
  })

  it('the ticker is the page\'s normalized one: a lower case query reads the same row', async () => {
    mockPage.mockResolvedValue(page('2026-06-30', 'BCBA:GGAL'))
    rows = [row({ ticker: 'BCBA:GGAL' })]
    expect((await get('?ticker=bcba%3Aggal')).status).toBe(200)
    expect(mockPage).toHaveBeenCalledWith('bcba:ggal')
    expect(ops[0].filters).toContainEqual(['ticker', 'BCBA:GGAL'])
  })
})

describe('POST /api/ai/asset-analysis', () => {
  it('a bad body is a 400 and nothing is read: not JSON, no ticker, a long ticker, a huge body', async () => {
    for (const b of ['{', {}, { ticker: '' }, { ticker: 'A'.repeat(41) }, { ticker: 5 }, { ticker: 'x'.repeat(5000) }]) expect((await post(b)).status).toBe(400)
    expect(mockPage).not.toHaveBeenCalled()
    expect(mockStreamChat).not.toHaveBeenCalled()
    expect(ops).toEqual([])
  })

  it('over 5 a minute is a 429 with no model call', async () => {
    mockRateLimit.mockResolvedValue(false)
    const res = await post()
    expect(res.status).toBe(429)
    expect(await res.json()).toEqual({ error: TOO_MANY_REQUESTS })
    expect(mockRateLimit).toHaveBeenCalledWith('rl:ai-asset-analysis:u1', 5, 60)
    expect(mockStreamChat).not.toHaveBeenCalled()
  })

  it('a rate limiter that is down is { status: error } with a fixed log line: no model call, nothing stored, no detail logged', async () => {
    mockRateLimit.mockRejectedValue(new Error(`redis down at ${KEY}`))
    const res = await post()
    expect(res.status).toBe(200)
    expect(await res.json()).toEqual({ status: 'error', message: ANALYSIS_ERROR })
    expect(mockStreamChat).not.toHaveBeenCalled()
    expect(rows).toEqual([])
    expect(logs[3].mock.calls).toEqual([['[API /ai/asset-analysis] rate limiter failed']])
    expect(logged()).not.toContain('redis down')
  })

  it('without settings it is a 409 with no model call', async () => {
    stored = null
    const res = await post()
    expect(res.status).toBe(409)
    expect(await res.json()).toEqual({ error: 'Configurá tu proveedor y API key.' })
    expect(mockStreamChat).not.toHaveBeenCalled()
  })

  it('an unknown ticker is a 400 or a 404, no model call', async () => {
    mockPage.mockRejectedValue(new AssetError('invalid'))
    expect((await post()).status).toBe(400)
    mockPage.mockRejectedValue(new AssetError('not_found'))
    expect((await post()).status).toBe(404)
    expect(mockStreamChat).not.toHaveBeenCalled()
  })

  it('an asset without balances is { status: unavailable }: no model call, nothing stored', async () => {
    mockPage.mockResolvedValue({ ...page(), metrics: null })
    expect(await (await post()).json()).toEqual({ status: 'unavailable' })
    expect(mockStreamChat).not.toHaveBeenCalled()
    expect(writes()).toEqual([])
  })

  it('an analysis already stored for this balance is returned as is: no model call, no write', async () => {
    rows = [row()]
    const body = await (await post()).json()
    expect(body).toEqual({ status: 'ready', analysis: shown(rows[0]) })
    expect(mockStreamChat).not.toHaveBeenCalled()
    expect(writes()).toEqual([])
  })

  it('generates, stores with on conflict do nothing under (user, ticker, as_of), re-reads and answers ready, with the notice', async () => {
    reply(text('- uno\n- dos'), done)
    const res = await post()
    expect(res.status).toBe(200)
    const fullText = `- uno\n- dos\n\n${ADVICE_NOTICE}`
    expect(await res.json()).toEqual({ status: 'ready', analysis: { ticker: 'MELI', asOf: '2026-06-30', text: fullText, provider: 'opencode-go', model: 'kimi-k3', createdAt: '2026-12-06T15:00:00.000Z' } })
    expect(mockStreamChat).toHaveBeenCalledTimes(1)
    const up = generations()[0]
    expect(up.table).toBe('ai_asset_analyses')
    expect(up.payload).toEqual({ user_id: 'u1', ticker: 'MELI', as_of: '2026-06-30', text: fullText, provider: 'opencode-go', model: 'kimi-k3' })
    expect(up.opts).toEqual({ onConflict: 'user_id,ticker,as_of', ignoreDuplicates: true })
    // The investor profile read (T10b) is another table: only the analyses' own operations are in order here.
    expect(ops.filter(o => o.table === 'ai_asset_analyses').map(o => o.op)).toEqual(['select', 'upsert', 'select']) // the check, the insert, the re-read
  })

  it('a newer balance is a new row: the old one stays', async () => {
    rows = [row({ as_of: '2026-03-31' })]
    reply(text('- nuevo'), done)
    expect((await (await post()).json()).analysis.asOf).toBe('2026-06-30')
    expect(rows.map(r => r.as_of)).toEqual(['2026-03-31', '2026-06-30'])
  })

  it('two requests at once end with one row and the same analysis', async () => {
    let n = 0
    mockStreamChat.mockImplementation(async function* () { const i = ++n; await new Promise(r => setTimeout(r, 5)); yield text(`- texto ${i}`); yield done })
    const [a, b] = await Promise.all([post(), post()])
    const [ja, jb] = [await a.json(), await b.json()]
    expect(rows).toHaveLength(1)
    expect(ja.analysis.text).toBe(jb.analysis.text)
    expect(ja.analysis.text).toBe(rows[0].text)
  })

  it('a provider error is { status: error, message } and nothing is stored', async () => {
    reply({ type: 'error', message: 'Tu clave de API no es válida.' })
    const res = await post()
    expect(res.status).toBe(200)
    expect(await res.json()).toEqual({ status: 'error', message: 'Tu clave de API no es válida.' })
    expect(rows).toEqual([])
  })

  it('a text that breaks the output rail is { status: error } and nothing is stored', async () => {
    reply(text('- ```js\nx\n```'), done)
    const body = await (await post()).json()
    expect(body.status).toBe('error')
    expect(JSON.stringify(body)).not.toContain('```')
    expect(body.message).toBe(ANALYSIS_ERROR)
    expect(rows).toEqual([])
  })

  it('a failed store or re-read is { status: error } with a fixed message, never the database\'s', async () => {
    upsertError = { message: 'boom: secret sql detail' }
    reply(text('- uno'), done)
    const body = await (await post()).json()
    expect(body).toEqual({ status: 'error', message: expect.any(String) })
    expect(JSON.stringify(body)).not.toContain('secret sql')
  })

  it('a provider that echoes the key in its error: the key is in no response and no log', async () => {
    reply({ type: 'error', message: `401 invalid key ${KEY}` })
    const body = JSON.stringify(await (await post()).json())
    expect(body).not.toContain(KEY)
    expect(logged()).not.toContain(KEY)
  })

  it('a failure while generating logs the error\'s name with the fixed line, never its message', async () => {
    for (const make of [() => new TypeError(`fetch failed for ${KEY}`), () => new DOMException(`aborted ${KEY}`, 'AbortError')]) {
      logs[3].mockClear()
      mockStreamChat.mockImplementation(async function* () { throw make() })
      const body = await (await post()).json()
      expect(body).toEqual({ status: 'error', message: expect.any(String) })
      expect(logs[3].mock.calls).toEqual([[`[API /ai/asset-analysis] generation failed: ${make().name}`]])
      expect(logged()).not.toContain(KEY)
    }
    expect(rows).toEqual([])
  })

  it('a generation that takes over 60 s is { status: error } and aborts the provider call', async () => {
    vi.useFakeTimers()
    let seen: AbortSignal | undefined
    mockStreamChat.mockImplementation(async function* (o: { signal: AbortSignal }) { seen = o.signal; await new Promise(() => {}) })
    const pending = post()
    await vi.advanceTimersByTimeAsync(59_000)
    expect(seen?.aborted).toBe(false)
    await vi.advanceTimersByTimeAsync(1_500)
    expect(await (await pending).json()).toEqual({ status: 'error', message: ANALYSIS_ERROR })
    expect(seen?.aborted).toBe(true)
    expect(rows).toEqual([])
  })

  it('a client that leaves (the request aborts) aborts the provider call', async () => {
    const leaves = new AbortController()
    let seen: AbortSignal | undefined
    mockStreamChat.mockImplementation(async function* (o: { signal: AbortSignal }) {
      seen = o.signal
      await new Promise((_, reject) => o.signal.addEventListener('abort', () => reject(new DOMException('aborted', 'AbortError'))))
    })
    const pending = POST(new NextRequest('http://localhost/api/ai/asset-analysis', { method: 'POST', body: JSON.stringify({ ticker: 'MELI' }), headers: { 'content-type': 'application/json' }, signal: leaves.signal }))
    await vi.waitFor(() => expect(seen).toBeDefined())
    expect(seen?.aborted).toBe(false)
    leaves.abort()
    expect(await (await pending).json()).toEqual({ status: 'error', message: expect.any(String) })
    expect(seen?.aborted).toBe(true)
    expect(rows).toEqual([])
  })

  it('a request already aborted starts the provider call aborted', async () => {
    const left = new AbortController()
    left.abort()
    let seen: AbortSignal | undefined
    mockStreamChat.mockImplementation(async function* (o: { signal: AbortSignal }) { seen = o.signal; yield text('- uno'); yield done })
    await POST(new NextRequest('http://localhost/api/ai/asset-analysis', { method: 'POST', body: JSON.stringify({ ticker: 'MELI' }), headers: { 'content-type': 'application/json' }, signal: left.signal }))
    expect(seen?.aborted).toBe(true)
  })

  it('records the usage of the call once, with no chat', async () => {
    reply(text('- uno'), { type: 'done', stopReason: 'end', usage: { inputTokens: 10, outputTokens: 5 } })
    await post()
    expect(ops.filter(o => o.table === 'ai_usage')).toEqual([expect.objectContaining({ op: 'insert', payload: expect.objectContaining({ kind: 'answer', chat_id: null, user_id: 'u1' }) })])
  })
})

// odd/tasks/ai-experience.md S13, T9d: an ON's ISIN is accepted as `ticker`. The analysis is stored under (user, ISIN, the ON
// data's date) and the model gets the ON's block; the asset page is never read for the ON itself.
describe('with an ISIN as the ticker (the ON page)', () => {
  const ON_AS_OF = '2026-12-05'
  const onRow = (over: Row = {}) => row({ ticker: ISIN, as_of: ON_AS_OF, text: '- guardado de la ON', ...over })
  const sentData = () => String((mockStreamChat.mock.calls[0][0] as { messages: { content: string }[] }).messages[0].content)

  it('GET reads the stored analysis for the ON data date from the catalog, with no model call and no page read', async () => {
    rows = [onRow(), row({ text: '- otra' })]
    const res = await get(`?ticker=${ISIN.toLowerCase()}`)
    expect(res.status).toBe(200)
    expect(await res.json()).toEqual({ status: 'ready', analysis: shown(rows[0]) })
    expect(mockCatalog).toHaveBeenCalledWith(session, { isin: ISIN })
    expect(mockPage).not.toHaveBeenCalled()
    expect(mockStreamChat).not.toHaveBeenCalled()
    expect(ops[0].filters).toEqual([['user_id', 'u1'], ['ticker', ISIN], ['as_of', ON_AS_OF]])
  })

  it('GET with nothing stored is none; with only an older data date it is stale with the previous one', async () => {
    expect(await (await get(`?ticker=${ISIN}`)).json()).toEqual({ status: 'none' })
    rows = [onRow({ as_of: '2026-11-01', text: '- viejo' })]
    expect(await (await get(`?ticker=${ISIN}`)).json()).toEqual({ status: 'none', stale: true, previous: shown(rows[0]) })
    expect(mockStreamChat).not.toHaveBeenCalled()
  })

  it('an ISIN that is not in the catalog is a 404, a catalog failure a 500 without its message; no model call', async () => {
    mockCatalog.mockResolvedValue({ analyses: [], asOf: null, stale: true, prices: { ok: false, fetchedAt: null } })
    expect((await get(`?ticker=${ISIN}`)).status).toBe(404)
    expect((await post({ ticker: ISIN })).status).toBe(404)
    mockCatalog.mockRejectedValue(new Error('boom: secret sql detail'))
    const res = await post({ ticker: ISIN })
    expect(res.status).toBe(500)
    expect(JSON.stringify(await res.json())).not.toContain('secret sql')
    expect(mockStreamChat).not.toHaveBeenCalled()
  })

  // R3-002 (review-490a46f863532fc6): the analysis is the one whose ISIN was asked, not whichever the catalog lists first.
  it('uses the analysis whose ISIN was asked even when the catalog lists another ON first; none of that ISIN is a 404 with no model call', async () => {
    const other = { ...onAnalysis(), row: { ...onAnalysis().row, isin: 'ARBYMA000019', tickerO: 'OTROO' }, detail: { ...onAnalysis().detail, asOf: '2026-12-01' } }
    mockCatalog.mockResolvedValue({ analyses: [other, onAnalysis()], asOf: ON_AS_OF, stale: false, prices: { ok: true, quiet: false, fetchedAt: null } })
    reply(text('- uno'), done)
    expect((await post({ ticker: ISIN.toLowerCase() })).status).toBe(200)
    expect(sentData()).toContain(`"isin":"${ISIN}"`)
    expect(sentData()).not.toContain('OTROO')
    expect(generations()[0].payload).toMatchObject({ ticker: ISIN, as_of: ON_AS_OF })
    mockStreamChat.mockClear()
    mockCatalog.mockResolvedValue({ analyses: [other], asOf: null, stale: false, prices: { ok: true, quiet: false, fetchedAt: null } })
    expect((await post({ ticker: ISIN })).status).toBe(404)
    expect(mockStreamChat).not.toHaveBeenCalled()
  })

  it('without settings GET is not_set_up and POST a 409, before the catalog is read', async () => {
    stored = null
    expect(await (await get(`?ticker=${ISIN}`)).json()).toEqual({ status: 'not_set_up' })
    expect((await post({ ticker: ISIN })).status).toBe(409)
    expect(mockCatalog).not.toHaveBeenCalled()
  })

  it('POST generates with the ON\'s block, stores under (user, ISIN, data date) on conflict do nothing and answers ready', async () => {
    reply(text('- **Rendimiento:** 8,1 %.'), done)
    const res = await post({ ticker: ISIN.toLowerCase() })
    expect(res.status).toBe(200)
    const fullText = `- **Rendimiento:** 8,1 %.\n\n${ADVICE_NOTICE}`
    expect(await res.json()).toEqual({ status: 'ready', analysis: { ticker: ISIN, asOf: ON_AS_OF, text: fullText, provider: 'opencode-go', model: 'kimi-k3', createdAt: '2026-12-06T15:00:00.000Z' } })
    expect(mockStreamChat).toHaveBeenCalledTimes(1)
    expect(sentData()).toContain(`"isin":"${ISIN}"`)
    expect(sentData()).toContain('"tir_pct":8.12')
    expect(mockRateLimit).toHaveBeenCalledWith('rl:ai-asset-analysis:u1', 5, 60)
    const up = generations()[0]
    expect(up.payload).toEqual({ user_id: 'u1', ticker: ISIN, as_of: ON_AS_OF, text: fullText, provider: 'opencode-go', model: 'kimi-k3' })
    expect(up.opts).toEqual({ onConflict: 'user_id,ticker,as_of', ignoreDuplicates: true })
  })

  it('POST for a mapped issuer reads that company\'s page (once) and sends its reading; the ON data date is the key, not the balance date', async () => {
    mockPage.mockResolvedValue(page('2026-06-30', 'BCBA:YPFD'))
    reply(text('- uno'), done)
    const body = await (await post({ ticker: ISIN })).json()
    expect(mockPage).toHaveBeenCalledTimes(1)
    expect(mockPage).toHaveBeenCalledWith('BCBA:YPFD')
    expect(sentData()).toContain('"issuer_company":{"ticker":"BCBA:YPFD"')
    expect(body.analysis.asOf).toBe(ON_AS_OF)
  })

  it('POST for an analysis already stored for this data date returns it: no model call, no write, no issuer read', async () => {
    rows = [onRow()]
    expect(await (await post({ ticker: ISIN })).json()).toEqual({ status: 'ready', analysis: shown(rows[0]) })
    expect(mockStreamChat).not.toHaveBeenCalled()
    expect(mockPage).not.toHaveBeenCalled()
    expect(writes()).toEqual([])
  })

  it('a text that breaks the output rail, a provider error and a key echoed in the error: the same fixed answers, nothing stored, no key in a log', async () => {
    reply(text('- ```js\nx\n```'), done)
    expect(await (await post({ ticker: ISIN })).json()).toEqual({ status: 'error', message: ANALYSIS_ERROR })
    reply({ type: 'error', message: `401 invalid key ${KEY}` })
    expect(JSON.stringify(await (await post({ ticker: ISIN })).json())).not.toContain(KEY)
    expect(rows).toEqual([])
    expect(logged()).not.toContain(KEY)
  })

  it('records the usage once, with no chat; a company ticker still never reads the catalog', async () => {
    reply(text('- uno'), { type: 'done', stopReason: 'end', usage: { inputTokens: 10, outputTokens: 5 } })
    await post({ ticker: ISIN })
    expect(ops.filter(o => o.table === 'ai_usage')).toHaveLength(1)
    mockCatalog.mockClear()
    reply(text('- uno'), done)
    await post({ ticker: 'MELI' })
    expect(mockCatalog).not.toHaveBeenCalled()
  })
})
