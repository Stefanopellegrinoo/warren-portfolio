// @vitest-environment node
// odd/tasks/ai-experience.md S9, T5a: GET /api/ai/plan reads the live plan meters of the caller's provider with the
// stored key (decrypted for this one call); the key and the provider's body never reach a response or a log.
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { NextResponse } from 'next/server'
import { randomBytes } from 'node:crypto'
import { TOO_MANY_REQUESTS } from '@/lib/rate-limit'

process.env.AI_KEY_ENCRYPTION_KEY = randomBytes(32).toString('base64')

const mockRequireUser = vi.fn()
vi.mock('@/lib/api-auth', () => ({ requireUser: (...a: unknown[]) => mockRequireUser(...a), isAuthFailure: (r: object) => 'error' in r }))
const mockRateLimit = vi.fn()
vi.mock('@/lib/rate-limit', async importOriginal => ({ ...(await importOriginal<typeof import('@/lib/rate-limit')>()), rateLimit: (...a: unknown[]) => mockRateLimit(...a) }))
const mockConfigured = vi.fn()
vi.mock('@/lib/ai/crypto', async importOriginal => ({ ...(await importOriginal<typeof import('@/lib/ai/crypto')>()), aiConfigured: () => mockConfigured() }))

let stored: { provider: string; model: string; api_key_ciphertext: string } | null
let dbError: unknown
const reads: unknown[][] = []
vi.mock('@/lib/supabase-server', () => ({
  createServiceClient: () => ({
    from: (table: string) => {
      const q: unknown[] = [table]
      const chain = {
        select: (c: string) => { q.push(['select', c]); return chain },
        eq: (...a: unknown[]) => { q.push(['eq', ...a]); return chain },
        maybeSingle: () => { reads.push(q); return Promise.resolve(dbError ? { data: null, error: dbError } : { data: stored, error: null }) },
      }
      return chain
    },
  }),
}))

const { GET } = await import('../route')
const { encryptApiKey } = await import('@/lib/ai/crypto')

const KEY = 'sk-live-SECRET-key-123'
const URL_ = 'https://opencode.ai/inference/go/v1/usage'
const ERROR = 'No pudimos leer el uso de tu plan.'
const fetchMock = vi.fn()
const meter = (over: object = {}) => ({ status: 'ok', percent: 12.5, resetsAt: '2026-12-06T20:00:00.000Z', ...over })
const BODY = { usage: { rolling: meter(), weekly: meter({ percent: 40, resetsAt: '2026-12-08T03:00:00.000Z' }), monthly: meter({ percent: 91, status: 'rate-limited', resetsAt: '2027-01-01T03:00:00.000Z' }) } }
const ok = (body: unknown) => new Response(JSON.stringify(body), { status: 200 })
const goSettings = () => ({ provider: 'opencode-go', model: 'kimi-k3', api_key_ciphertext: encryptApiKey(KEY, 'u1') })
let logs: ReturnType<typeof vi.spyOn>[]

beforeEach(() => {
  stored = goSettings()
  dbError = null
  reads.length = 0
  mockConfigured.mockReset().mockReturnValue(true)
  mockRateLimit.mockReset().mockResolvedValue(true)
  mockRequireUser.mockReset().mockResolvedValue({ supabase: {}, user: { id: 'u1' } })
  fetchMock.mockReset().mockImplementation(async () => ok(BODY))
  vi.stubGlobal('fetch', fetchMock)
  logs = [vi.spyOn(console, 'log'), vi.spyOn(console, 'info'), vi.spyOn(console, 'warn'), vi.spyOn(console, 'error')].map(s => s.mockImplementation(() => {}))
})
afterEach(() => { vi.unstubAllGlobals(); vi.restoreAllMocks() })

const logged = () => JSON.stringify(logs.map(l => l.mock.calls))

describe('GET /api/ai/plan', () => {
  it('401 without a session: nothing read, nothing fetched; requireUser takes no agentRead', async () => {
    mockRequireUser.mockResolvedValue({ error: NextResponse.json({ error: 'Tu sesión venció. Volvé a ingresar.' }, { status: 401 }) })
    expect((await GET()).status).toBe(401)
    expect(reads).toEqual([])
    expect(fetchMock).not.toHaveBeenCalled()
    expect(mockRequireUser.mock.calls.every(a => a.length === 0 || a[0] === undefined)).toBe(true)
  })

  it('503 without the master key, after auth: nothing read, nothing fetched', async () => {
    mockConfigured.mockReturnValue(false)
    const res = await GET()
    expect(res.status).toBe(503)
    expect(await res.json()).toEqual({ error: 'El asistente no está configurado.' })
    expect(reads).toEqual([])
    expect(fetchMock).not.toHaveBeenCalled()
  })

  it('over 30 a minute is a 429 that reads nothing and fetches nothing', async () => {
    mockRateLimit.mockResolvedValue(false)
    const res = await GET()
    expect(res.status).toBe(429)
    expect(await res.json()).toEqual({ error: TOO_MANY_REQUESTS })
    expect(mockRateLimit).toHaveBeenCalledWith('rl:ai-plan:u1', 30, 60)
    expect(reads).toEqual([])
    expect(fetchMock).not.toHaveBeenCalled()
  })

  it('409 without settings, and fetches nothing', async () => {
    stored = null
    const res = await GET()
    expect(res.status).toBe(409)
    expect(await res.json()).toEqual({ error: 'Configurá tu proveedor y API key.' })
    expect(fetchMock).not.toHaveBeenCalled()
  })

  it('reads only the caller\'s own settings row', async () => {
    await GET()
    expect(reads).toEqual([['ai_settings', ['select', 'provider, model, api_key_ciphertext'], ['eq', 'user_id', 'u1']]])
  })

  it('a provider without a plan endpoint is { provider, meters: null } and nothing is fetched', async () => {
    stored = { provider: 'anthropic', model: 'claude-sonnet-5-5', api_key_ciphertext: encryptApiKey(KEY, 'u1') }
    const res = await GET()
    expect(res.status).toBe(200)
    expect(await res.json()).toEqual({ provider: 'anthropic', meters: null })
    expect(fetchMock).not.toHaveBeenCalled()
  })

  it('fetches the plan URL with the decrypted key as Bearer, the warren user agent and a 10 s timeout', async () => {
    const timeout = vi.spyOn(AbortSignal, 'timeout')
    await GET()
    expect(fetchMock).toHaveBeenCalledTimes(1)
    const [url, init] = fetchMock.mock.calls[0] as [string, RequestInit]
    expect(url).toBe(URL_)
    const headers = new Headers(init.headers)
    expect(headers.get('authorization')).toBe(`Bearer ${KEY}`)
    expect(headers.get('user-agent')).toBe('warren/1.0')
    expect(init.method ?? 'GET').toBe('GET')
    expect(init.signal).toBeInstanceOf(AbortSignal)
    expect(init.redirect).toBe('error') // the Bearer key never follows a redirect
    expect(timeout).toHaveBeenCalledWith(10_000)
  })

  it('returns the three meters in order rolling, weekly, monthly, with percent, status and resetsAt', async () => {
    const res = await GET()
    expect(res.status).toBe(200)
    expect(await res.json()).toEqual({
      provider: 'opencode-go',
      meters: [
        { window: 'rolling', percent: 12.5, status: 'ok', resetsAt: '2026-12-06T20:00:00.000Z' },
        { window: 'weekly', percent: 40, status: 'ok', resetsAt: '2026-12-08T03:00:00.000Z' },
        { window: 'monthly', percent: 91, status: 'rate-limited', resetsAt: '2027-01-01T03:00:00.000Z' },
      ],
    })
  })

  it('clamps the percent to 0..100 and passes no other provider field through', async () => {
    fetchMock.mockImplementation(async () => ok({
      usage: { rolling: meter({ percent: 180, extra: 'x' }), weekly: meter({ percent: -5 }), monthly: meter({ percent: 0 }) },
      account: { email: 'someone@example.com' },
    }))
    const body = await (await GET()).json()
    expect(body.meters.map((m: { percent: number }) => m.percent)).toEqual([100, 0, 0])
    expect(JSON.stringify(body)).not.toContain('someone')
    expect(Object.keys(body.meters[0]).sort()).toEqual(['percent', 'resetsAt', 'status', 'window'])
  })

  it.each([
    ['a missing usage object', {}],
    ['usage that is not an object', { usage: 'x' }],
    ['no window at all', { usage: {} }],
    ['a body that is an array', []],
    ['null', null],
  ])('%s is the error path: 200, meters null, the fixed message', async (_, body) => {
    fetchMock.mockImplementation(async () => ok(body))
    const res = await GET()
    expect(res.status).toBe(200)
    expect(await res.json()).toEqual({ provider: 'opencode-go', meters: null, error: ERROR })
  })

  it.each([
    ['an unknown status', { status: 'weird' }],
    ['a percent that is a string', { percent: '50' }],
    ['a percent that is NaN-like (null)', { percent: null }],
    ['a resetsAt that is not a date', { resetsAt: 'tomorrow-ish' }],
    ['a resetsAt that is missing', { resetsAt: undefined }],
    ['a meter that is not an object', 'x'],
  ])('a window with %s is dropped; the valid ones stay', async (_, bad) => {
    fetchMock.mockImplementation(async () => ok({ usage: { rolling: typeof bad === 'string' ? bad : meter(bad), weekly: meter({ percent: 40 }), monthly: meter({ percent: 91 }) } }))
    const body = await (await GET()).json()
    expect(body.meters.map((m: { window: string }) => m.window)).toEqual(['weekly', 'monthly'])
  })

  it('when no window is valid it is the error path', async () => {
    fetchMock.mockImplementation(async () => ok({ usage: { rolling: meter({ status: 'x' }), weekly: 3, monthly: null } }))
    expect(await (await GET()).json()).toEqual({ provider: 'opencode-go', meters: null, error: ERROR })
  })

  it.each([401, 403, 429, 500, 503])('a provider %i is the error path, and its body is never read', async status => {
    const body = { cancel: vi.fn().mockResolvedValue(undefined) }
    const res = { ok: false, status, body, json: vi.fn(), text: vi.fn() }
    fetchMock.mockImplementation(async () => res)
    const out = await GET()
    expect(out.status).toBe(200)
    expect(await out.json()).toEqual({ provider: 'opencode-go', meters: null, error: ERROR })
    expect(res.json).not.toHaveBeenCalled()
    expect(res.text).not.toHaveBeenCalled()
    // operators see the status (never the key or the body), so a revoked key or an outage is not silent
    expect(logs[2].mock.calls.map((c: unknown[]) => c.join(' '))).toEqual([expect.stringMatching(new RegExp(`provider answered ${status}$`))])
  })

  it('a body with an unexpected shape is the error path and logs one fixed line', async () => {
    fetchMock.mockImplementation(async () => new Response(JSON.stringify({ usage: { rolling: 'x' } }), { status: 200 }))
    const res = await GET()
    expect(await res.json()).toEqual({ provider: 'opencode-go', meters: null, error: ERROR })
    expect(logs[2].mock.calls.map((c: unknown[]) => c.join(' '))).toEqual([expect.stringMatching(/unexpected plan usage shape$/)])
  })

  it.each([
    ['a network failure', () => Promise.reject(new TypeError('fetch failed'))],
    ['a timeout', () => Promise.reject(new DOMException('The operation was aborted due to timeout', 'TimeoutError'))],
    ['a body that is not JSON', async () => new Response('<html>nope</html>', { status: 200 })],
  ])('%s is the error path', async (_, impl) => {
    fetchMock.mockImplementation(impl)
    const res = await GET()
    expect(res.status).toBe(200)
    expect(await res.json()).toEqual({ provider: 'opencode-go', meters: null, error: ERROR })
  })

  it('never returns or logs the key or the provider\'s body, even when they echo the key (success, error status, bad body, thrown error)', async () => {
    const echo = { usage: { rolling: meter({ status: `key ${KEY}` }), weekly: 1 }, debug: `Authorization: Bearer ${KEY}` }
    const impls: (() => Promise<unknown>)[] = [
      async () => ok({ ...BODY, debug: `Bearer ${KEY}` }),
      async () => ok(echo),
      async () => new Response(`bad Bearer ${KEY}`, { status: 401 }),
      async () => new Response(`not json ${KEY}`, { status: 200 }),
      () => Promise.reject(new Error(`connect failed with Bearer ${KEY}`)),
    ]
    for (const impl of impls) {
      fetchMock.mockImplementation(impl)
      const res = await GET()
      expect(await res.text()).not.toContain(KEY)
    }
    expect(logged()).not.toContain(KEY)
    expect(logged()).not.toContain('not json')
    expect(logged()).not.toContain('debug')
  })

  it('a database failure is a generic 500 that leaks nothing and fetches nothing', async () => {
    dbError = { message: 'relation "ai_settings" does not exist' }
    const res = await GET()
    expect(res.status).toBe(500)
    expect(await res.text()).not.toContain('relation')
    expect(fetchMock).not.toHaveBeenCalled()
  })

  it('a stored ciphertext that does not decrypt is a generic 500 that leaks nothing and fetches nothing', async () => {
    stored = { ...goSettings(), api_key_ciphertext: encryptApiKey(KEY, 'someone-else') }
    const res = await GET()
    expect(res.status).toBe(500)
    expect(await res.text()).not.toContain(KEY)
    expect(fetchMock).not.toHaveBeenCalled()
  })
})
