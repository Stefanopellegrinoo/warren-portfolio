// @vitest-environment node
// odd/tasks/ai-assistant.md S1, S2: the model list of a provider, fetched with the key being typed (not stored)
// or with the stored key; the key and its ciphertext never appear in a response.
import { describe, it, expect, vi, beforeEach } from 'vitest'
import { NextRequest, NextResponse } from 'next/server'
import { randomBytes } from 'node:crypto'
import { TOO_MANY_REQUESTS } from '@/lib/rate-limit'

process.env.AI_KEY_ENCRYPTION_KEY = randomBytes(32).toString('base64')

const mockRequireUser = vi.fn()
vi.mock('@/lib/api-auth', () => ({ requireUser: (...a: unknown[]) => mockRequireUser(...a), isAuthFailure: (r: object) => 'error' in r }))
const mockRateLimit = vi.fn()
vi.mock('@/lib/rate-limit', async importOriginal => ({ ...(await importOriginal<typeof import('@/lib/rate-limit')>()), rateLimit: (...a: unknown[]) => mockRateLimit(...a) }))
const mockConfigured = vi.fn()
vi.mock('@/lib/ai/crypto', async importOriginal => ({ ...(await importOriginal<typeof import('@/lib/ai/crypto')>()), aiConfigured: () => mockConfigured() }))
const mockListModels = vi.fn()
vi.mock('@/lib/ai/providers', async importOriginal => ({ ...(await importOriginal<typeof import('@/lib/ai/providers')>()), listModels: (...a: unknown[]) => mockListModels(...a) }))

let stored: { provider: string; api_key_ciphertext: string } | null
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

const { POST } = await import('../route')
const { encryptApiKey } = await import('@/lib/ai/crypto')
const { ProviderError } = await import('@/lib/ai/providers')

const KEY = 'sk-live-SECRET-key-123'
const post = (body: unknown, headers: Record<string, string> = {}) =>
  new NextRequest('http://localhost/api/ai/models', { method: 'POST', body: typeof body === 'string' ? body : JSON.stringify(body), headers: { 'content-type': 'application/json', ...headers } })
const MODELS = [{ id: 'm1', name: 'Model 1' }]

beforeEach(() => {
  stored = null
  dbError = null
  reads.length = 0
  mockConfigured.mockReset().mockReturnValue(true)
  mockRateLimit.mockReset().mockResolvedValue(true)
  mockRequireUser.mockReset().mockResolvedValue({ supabase: {}, user: { id: 'u1' } })
  mockListModels.mockReset().mockResolvedValue(MODELS)
})

describe('POST /api/ai/models', () => {
  it('401 without a session, nothing called; requireUser takes no agentRead', async () => {
    mockRequireUser.mockResolvedValue({ error: NextResponse.json({ error: 'Tu sesión venció. Volvé a ingresar.' }, { status: 401 }) })
    expect((await POST(post({ provider: 'anthropic', apiKey: KEY }))).status).toBe(401)
    expect(mockListModels).not.toHaveBeenCalled()
    expect(mockRequireUser.mock.calls.every(a => a.length === 0 || a[0] === undefined)).toBe(true)
  })

  it('503 without the master key, after auth, nothing called', async () => {
    mockConfigured.mockReturnValue(false)
    const res = await POST(post({ provider: 'anthropic', apiKey: KEY }))
    expect(res.status).toBe(503)
    expect(await res.json()).toEqual({ error: 'El asistente no está configurado.' })
    expect(mockListModels).not.toHaveBeenCalled()
    expect(reads).toEqual([])
  })

  it('with a typed key lists the models with it, stores nothing and reads nothing', async () => {
    const res = await POST(post({ provider: 'opencode-go', apiKey: `  ${KEY} ` }))
    expect(res.status).toBe(200)
    expect(await res.json()).toEqual({ models: MODELS })
    expect(mockListModels).toHaveBeenCalledWith(expect.objectContaining({ providerId: 'opencode-go', apiKey: KEY }))
    expect(reads).toEqual([])
  })

  it('without a key uses the stored key of the same provider, read only for the caller', async () => {
    stored = { provider: 'anthropic', api_key_ciphertext: encryptApiKey(KEY, 'u1') }
    const res = await POST(post({ provider: 'anthropic' }))
    expect(res.status).toBe(200)
    expect(await res.json()).toEqual({ models: MODELS })
    expect(mockListModels).toHaveBeenCalledWith(expect.objectContaining({ providerId: 'anthropic', apiKey: KEY }))
    expect(reads).toEqual([['ai_settings', ['select', 'provider, api_key_ciphertext'], ['eq', 'user_id', 'u1']]])
  })

  it.each([
    ['no stored row', null, 'anthropic'],
    ['a stored key of another provider', { provider: 'opencode-go', api_key_ciphertext: 'x' }, 'anthropic'],
  ])('without a key and %s is a 409 and calls no provider', async (_, row, provider) => {
    stored = row
    const res = await POST(post({ provider }))
    expect(res.status).toBe(409)
    expect(await res.json()).toEqual({ error: 'Configurá tu proveedor y API key.' })
    expect(mockListModels).not.toHaveBeenCalled()
  })

  it('a stored ciphertext that does not decrypt (other user / tampered) is a generic 500 that leaks nothing', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {})
    stored = { provider: 'anthropic', api_key_ciphertext: encryptApiKey(KEY, 'someone-else') }
    const res = await POST(post({ provider: 'anthropic' }))
    expect(res.status).toBe(500)
    expect(await res.text()).not.toContain(KEY)
    expect(mockListModels).not.toHaveBeenCalled()
  })

  it.each([
    ['an unknown provider', { provider: 'openai', apiKey: KEY }],
    ['a missing provider', { apiKey: KEY }],
  ])('%s is a 400 and calls no provider', async (_, body) => {
    const res = await POST(post(body))
    expect(res.status).toBe(400)
    expect(await res.json()).toEqual({ error: 'Proveedor desconocido.' })
    expect(mockListModels).not.toHaveBeenCalled()
  })

  it.each([
    ['a blank key', { provider: 'anthropic', apiKey: '  ' }],
    ['a key over 500 chars', { provider: 'anthropic', apiKey: 'k'.repeat(501) }],
  ])('%s is a 400 with the key message', async (_, body) => {
    const res = await POST(post(body))
    expect(res.status).toBe(400)
    expect(await res.json()).toEqual({ error: 'La API key debe tener entre 1 y 500 caracteres.' })
    expect(mockListModels).not.toHaveBeenCalled()
  })

  it('a body that is not JSON or over 4 KB is a 400', async () => {
    expect((await POST(post('{"provider": '))).status).toBe(400)
    expect((await POST(post({ provider: 'anthropic', apiKey: 'k', pad: 'x'.repeat(5000) }))).status).toBe(400)
    expect(mockListModels).not.toHaveBeenCalled()
  })

  it('a provider failure is a 502 with the adapter message and without the key', async () => {
    mockListModels.mockRejectedValue(new ProviderError('La API key no es válida o no tiene permiso.', 401))
    const res = await POST(post({ provider: 'anthropic', apiKey: KEY }))
    expect(res.status).toBe(502)
    const text = await res.text()
    expect(JSON.parse(text)).toEqual({ error: 'La API key no es válida o no tiene permiso.' })
    expect(text).not.toContain(KEY)
  })

  it('an unexpected error from the adapter is a 502 with a generic Spanish message, not its text', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {})
    mockListModels.mockRejectedValue(new Error(`boom ${KEY}`))
    const res = await POST(post({ provider: 'anthropic', apiKey: KEY }))
    expect(res.status).toBe(502)
    expect(await res.text()).not.toContain(KEY)
  })

  it('over 10 a minute is a 429 that calls no provider', async () => {
    mockRateLimit.mockResolvedValue(false)
    const res = await POST(post({ provider: 'anthropic', apiKey: KEY }))
    expect(res.status).toBe(429)
    expect(await res.json()).toEqual({ error: TOO_MANY_REQUESTS })
    expect(mockRateLimit).toHaveBeenCalledWith('rl:ai-models:u1', 10, 60)
    expect(mockListModels).not.toHaveBeenCalled()
  })

  it('a database failure is a generic 500', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {})
    dbError = { message: 'relation "ai_settings" does not exist' }
    const res = await POST(post({ provider: 'anthropic' }))
    expect(res.status).toBe(500)
    expect(await res.text()).not.toContain('relation')
  })
})
