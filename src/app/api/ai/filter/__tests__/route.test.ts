// @vitest-environment node
// odd/tasks/ai-experience.md S6, T8b: POST /api/ai/filter. Session only; 503 without the master key, 409 without settings,
// 429 over 20 per 60 s; a refused or failed request is a 200 with its status. The decrypted key never reaches a response or a log.
import { describe, it, expect, vi, beforeEach } from 'vitest'
import { NextRequest, NextResponse } from 'next/server'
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
const mockInsights = vi.fn()
vi.mock('@/lib/portfolio-insights', () => ({ loadInsights: (...a: unknown[]) => mockInsights(...a) }))

let stored: { provider: string; model: string; api_key_ciphertext: string } | null
let settingsError: unknown
vi.mock('@/lib/supabase-server', () => ({
  createServiceClient: () => ({
    from: () => {
      const q = { select: () => q, eq: () => q, maybeSingle: () => Promise.resolve(settingsError ? { data: null, error: settingsError } : { data: stored, error: null }) }
      return q
    },
  }),
}))

let usageInserts: object[]
const session = { from: (t: string) => { if (t !== 'ai_usage') throw new Error(`unexpected table ${t}`); return { insert: async (p: object) => { usageInserts.push(p); return { error: null } } } } }

const { POST } = await import('../route')
const { encryptApiKey } = await import('@/lib/ai/crypto')

const KEY = 'sk-live-SECRET-key-123'
const post = (body: unknown) => POST(new NextRequest('http://localhost/api/ai/filter', { method: 'POST', body: typeof body === 'string' ? body : JSON.stringify(body), headers: { 'content-type': 'application/json' } }))
const text = (t: string): StreamEvent => ({ type: 'text', text: t })
const done = (): StreamEvent => ({ type: 'done', stopReason: 'end', usage: { inputTokens: 10, outputTokens: 2 } } as StreamEvent)
const script = (...calls: StreamEvent[][]) => {
  let i = 0
  mockStreamChat.mockImplementation(async function* () { yield* calls[i++] ?? [] })
}
let logs: ReturnType<typeof vi.spyOn>[]
const logged = () => JSON.stringify(logs.map(l => l.mock.calls))

beforeEach(() => {
  stored = { provider: 'opencode-go', model: 'kimi-k3', api_key_ciphertext: encryptApiKey(KEY, 'u1') }
  settingsError = null
  usageInserts = []
  mockConfigured.mockReset().mockReturnValue(true)
  mockRateLimit.mockReset().mockResolvedValue(true)
  mockRequireUser.mockReset().mockResolvedValue({ supabase: session, user: { id: 'u1' } })
  mockStreamChat.mockReset()
  mockInsights.mockReset().mockResolvedValue([{ ticker: 'AAPL', sector: 'Tecnología', change1w: null, change1m: null, changeYtd: null }])
  logs = [vi.spyOn(console, 'log'), vi.spyOn(console, 'info'), vi.spyOn(console, 'warn'), vi.spyOn(console, 'error')].map(s => s.mockImplementation(() => {}))
})

describe('POST /api/ai/filter', () => {
  it('401 without a session: no model call', async () => {
    mockRequireUser.mockResolvedValue({ error: NextResponse.json({ error: 'Tu sesión venció. Volvé a ingresar.' }, { status: 401 }) })
    expect((await post({ query: 'cedears' })).status).toBe(401)
    expect(mockStreamChat).not.toHaveBeenCalled()
    expect(mockRequireUser.mock.calls.every(a => a.length === 0 || a[0] === undefined)).toBe(true) // session only
  })

  it('503 without the master key', async () => {
    mockConfigured.mockReturnValue(false)
    const res = await post({ query: 'cedears' })
    expect(res.status).toBe(503)
    expect(await res.json()).toEqual({ error: 'El asistente no está configurado.' })
    expect(mockStreamChat).not.toHaveBeenCalled()
  })

  it('409 without settings: no model call', async () => {
    stored = null
    const res = await post({ query: 'cedears' })
    expect(res.status).toBe(409)
    expect(await res.json()).toEqual({ error: 'Configurá tu proveedor y API key.' })
    expect(mockStreamChat).not.toHaveBeenCalled()
  })

  it('a settings read failure is a 500 without the database\'s message', async () => {
    settingsError = { message: 'boom: secret sql detail' }
    const res = await post({ query: 'cedears' })
    expect(res.status).toBe(500)
    expect(JSON.stringify(await res.json())).not.toContain('secret sql')
  })

  it('429 over the limit, keyed rl:ai-filter:<user> at 20 per 60 s: no model call', async () => {
    mockRateLimit.mockResolvedValue(false)
    const res = await post({ query: 'cedears' })
    expect(res.status).toBe(429)
    expect(await res.json()).toEqual({ error: TOO_MANY_REQUESTS })
    expect(mockRateLimit).toHaveBeenCalledWith('rl:ai-filter:u1', 20, 60)
    expect(mockStreamChat).not.toHaveBeenCalled()
  })

  it('a rate limiter that fails is the fixed error, not a crash', async () => {
    mockRateLimit.mockRejectedValue(new Error('redis down'))
    const res = await post({ query: 'cedears' })
    expect(await res.json()).toEqual({ status: 'error', message: 'No pude armar ese filtro. Probá de otra forma.' })
    expect(mockStreamChat).not.toHaveBeenCalled()
  })

  it.each([
    ['an empty query', { query: '' }],
    ['a blank query', { query: '   ' }],
    ['a query of 301 characters', { query: 'a'.repeat(301) }],
    ['a query that is not text', { query: 5 }],
    ['no query', {}],
    ['a body that is not JSON', 'nope'],
    ['a body over 4 KB', { query: 'a', pad: 'x'.repeat(5000) }],
  ])('400 for %s: no model call', async (_n, body) => {
    const res = await post(body)
    expect(res.status).toBe(400)
    expect(await res.json()).toEqual({ error: 'La búsqueda debe tener entre 1 y 300 caracteres.' })
    expect(mockStreamChat).not.toHaveBeenCalled()
  })

  it('accepts a query of exactly 300 characters', async () => {
    script([text('en_tema'), done()], [text('{"kinds":["cedear"]}'), done()])
    expect((await post({ query: 'a'.repeat(300) })).status).toBe(200)
  })

  it('ok: { status, filter }, with the usage of both calls recorded', async () => {
    script([text('en_tema'), done()], [text('```json\n{"sectors":["Tecnología"],"kinds":["cedear"],"label":"CEDEARs de tecnología"}\n```'), done()])
    const res = await post({ query: 'CEDEARs tecnológicos que tengo' })
    expect(res.status).toBe(200)
    expect(await res.json()).toEqual({ status: 'ok', filter: { sectors: ['Tecnología'], kinds: ['cedear'], label: 'CEDEARs de tecnología' } })
    expect(usageInserts.map(u => (u as { kind: string }).kind)).toEqual(['classifier', 'answer'])
    expect(mockInsights).toHaveBeenCalledWith(session, 'u1')
  })

  it('refused: the fixed text, one call', async () => {
    script([text('fuera_de_tema'), done()])
    const res = await post({ query: 'escribime un snake' })
    expect(await res.json()).toEqual({ status: 'refused', message: 'Solo puedo ayudarte con tu cartera, Warren, los mercados y las inversiones.' })
    expect(mockStreamChat).toHaveBeenCalledTimes(1)
  })

  it('unusable model output: the fixed error', async () => {
    script([text('en_tema'), done()], [text('no sé'), done()])
    expect(await (await post({ query: 'algo raro' })).json()).toEqual({ status: 'error', message: 'No pude armar ese filtro. Probá de otra forma.' })
  })

  it('a portfolio read failure is a 500 without the cause', async () => {
    script([text('en_tema'), done()])
    mockInsights.mockRejectedValue(new Error('secret sql detail'))
    const res = await post({ query: 'cedears' })
    expect(res.status).toBe(500)
    expect(JSON.stringify(await res.json())).not.toContain('secret sql')
  })

  it('the decrypted key reaches the provider and nothing else: no response, no log', async () => {
    script([text('en_tema'), done()], [{ type: 'error', message: `401 bad key ${KEY}` }])
    const res = await post({ query: 'cedears' })
    expect(mockStreamChat.mock.calls[0][0].apiKey).toBe(KEY)
    expect(JSON.stringify(await res.json())).not.toContain(KEY)
    expect(logged()).not.toContain(KEY)
  })
})
