// @vitest-environment node
// odd/tasks/ai-assistant.md S1: a signed-in user sets provider, model and API key; the key is stored encrypted
// (bound to the user id), no response ever carries it or its ciphertext, and without the master key every
// assistant endpoint answers 503.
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

// An in-memory ai_settings table behind the supabase-js calls the route makes, recording each one.
type Row = { user_id: string; provider: string; model: string; api_key_ciphertext: string; created_at: string; updated_at: string }
let rows: Row[]
let dbError: unknown
const calls: unknown[][] = []
const pick = (r: Row, cols: string) => Object.fromEntries(cols.split(',').map(c => c.trim()).map(c => [c, r[c as keyof Row]]))
function table() {
  let op = 'select', cols = '*', payload: Partial<Row> = {}, userId: unknown
  const chain = {
    select: (c: string) => { cols = c; return chain },
    upsert: (p: Partial<Row>, opts: unknown) => { op = 'upsert'; payload = p; calls.push(['upsert', p, opts]); return chain },
    update: (p: Partial<Row>) => { op = 'update'; payload = p; return chain },
    delete: () => { op = 'delete'; return chain },
    eq: (col: string, v: unknown) => { calls.push([op, 'eq', col, v, cols]); userId = v; return chain },
    maybeSingle: () => run(),
    single: () => run(),
    then: (res: (v: unknown) => unknown, rej?: (e: unknown) => unknown) => run().then(res, rej),
  }
  async function run() {
    if (dbError) return { data: null, error: dbError }
    const mine = rows.find(r => r.user_id === (userId ?? payload.user_id))
    if (op === 'select') return { data: mine ? pick(mine, cols) : null, error: null }
    if (op === 'delete') { rows = rows.filter(r => r !== mine); return { data: null, error: null } }
    if (op === 'update') {
      if (!mine) return { data: null, error: null }
      Object.assign(mine, payload)
      return { data: pick(mine, cols), error: null }
    }
    if (mine) Object.assign(mine, payload)
    else rows.push({ created_at: 'c', ...payload } as Row)
    return { data: pick(mine ?? rows.at(-1)!, cols), error: null }
  }
  return chain
}
vi.mock('@/lib/supabase-server', () => ({ createServiceClient: () => ({ from: (t: string) => { calls.push(['from', t]); return table() } }) }))

const { GET, PUT, DELETE } = await import('../route')
const { decryptApiKey } = await import('@/lib/ai/crypto')

const KEY = 'sk-live-SECRET-key-123'
const put = (body: unknown, headers: Record<string, string> = {}) =>
  new NextRequest('http://localhost/api/ai/settings', { method: 'PUT', body: typeof body === 'string' ? body : JSON.stringify(body), headers: { 'content-type': 'application/json', ...headers } })
const seed = (over: Partial<Row> = {}) => rows.push({ user_id: 'u1', provider: 'anthropic', model: 'claude-a', api_key_ciphertext: 'v1:CIPHER-STORED', created_at: 'c', updated_at: '2026-12-01T00:00:00Z', ...over })

beforeEach(() => {
  rows = []
  dbError = null
  calls.length = 0
  mockConfigured.mockReset().mockReturnValue(true)
  mockRateLimit.mockReset().mockResolvedValue(true)
  mockRequireUser.mockReset().mockResolvedValue({ supabase: {}, user: { id: 'u1' } })
})

const NOT_CONFIGURED = { error: 'El asistente no está configurado.' }
// Reads the body, so call it last or pass a clone.
const noSecrets = async (res: Response) => {
  const text = await res.text()
  expect(text).not.toContain(KEY)
  expect(text).not.toContain('CIPHER-STORED')
  expect(text).not.toContain('api_key_ciphertext')
  expect(text).not.toContain('v1:')
}

describe('session and configuration', () => {
  it('every method answers 401 without a session and touches nothing; requireUser is called without agentRead', async () => {
    mockRequireUser.mockResolvedValue({ error: NextResponse.json({ error: 'Tu sesión venció. Volvé a ingresar.' }, { status: 401 }) })
    for (const res of [await GET(), await PUT(put({ provider: 'anthropic', model: 'm', apiKey: 'k' })), await DELETE()]) expect(res.status).toBe(401)
    expect(calls).toEqual([])
    expect(mockRequireUser.mock.calls.every(a => a.length === 0 || a[0] === undefined)).toBe(true)
  })

  it('without the master key every method answers 503 (after auth) and touches nothing', async () => {
    mockConfigured.mockReturnValue(false)
    for (const res of [await GET(), await PUT(put({ provider: 'anthropic', model: 'm', apiKey: 'k' })), await DELETE()]) {
      expect(res.status).toBe(503)
      expect(await res.json()).toEqual(NOT_CONFIGURED)
    }
    expect(calls).toEqual([])
  })

  it('a signed-out request is a 401 even when the assistant is not configured', async () => {
    mockConfigured.mockReturnValue(false)
    mockRequireUser.mockResolvedValue({ error: NextResponse.json({ error: 'x' }, { status: 401 }) })
    expect((await GET()).status).toBe(401)
  })
})

describe('GET /api/ai/settings', () => {
  it('a user with nothing saved gets the provider list and null settings', async () => {
    const res = await GET()
    expect(res.status).toBe(200)
    expect(await res.json()).toEqual({
      providers: [
        { id: 'anthropic', label: 'Claude (Anthropic)' },
        { id: 'opencode-go', label: 'OpenCode Go', note: 'OpenCode Go está pensado para agentes de código y OpenCode monitorea el uso.' },
      ],
      settings: null,
    })
  })

  it('reads only the caller\'s row and only provider, model and updated_at; never returns the key or ciphertext', async () => {
    seed()
    seed({ user_id: 'u2', provider: 'opencode-go', model: 'other' })
    const res = await GET()
    expect((await res.clone().json()).settings).toEqual({ provider: 'anthropic', model: 'claude-a', hasKey: true, updatedAt: '2026-12-01T00:00:00Z' })
    expect(calls).toContainEqual(['select', 'eq', 'user_id', 'u1', 'provider, model, updated_at'])
    await noSecrets(res)
  })

  it('a database failure is a generic 500', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {})
    dbError = { message: 'relation "ai_settings" does not exist' }
    const res = await GET()
    expect(res.status).toBe(500)
    expect(await res.text()).not.toContain('relation')
  })
})

describe('PUT /api/ai/settings', () => {
  it('first save: encrypts the key bound to the user, returns the settings and never the key', async () => {
    const res = await PUT(put({ provider: 'opencode-go', model: '  kimi-k3  ', apiKey: `  ${KEY}  ` }))
    expect(res.status).toBe(200)
    const body = await res.clone().json()
    expect(body.settings).toMatchObject({ provider: 'opencode-go', model: 'kimi-k3', hasKey: true })
    expect(typeof body.settings.updatedAt).toBe('string')
    expect(body.providers).toHaveLength(2)
    expect(rows).toHaveLength(1)
    expect(rows[0]).toMatchObject({ user_id: 'u1', provider: 'opencode-go', model: 'kimi-k3' })
    expect(rows[0].api_key_ciphertext).toMatch(/^v1:/)
    expect(rows[0].api_key_ciphertext).not.toContain(KEY)
    expect(decryptApiKey(rows[0].api_key_ciphertext, 'u1')).toBe(KEY)
    expect(() => decryptApiKey(rows[0].api_key_ciphertext, 'u2')).toThrow()
    expect(calls).toContainEqual(['upsert', expect.objectContaining({ user_id: 'u1' }), { onConflict: 'user_id' }])
    await noSecrets(res)
  })

  it('replaces the key of the same provider', async () => {
    seed()
    const res = await PUT(put({ provider: 'anthropic', model: 'claude-b', apiKey: KEY }))
    expect(res.status).toBe(200)
    expect(rows).toHaveLength(1)
    expect(rows[0].model).toBe('claude-b')
    expect(decryptApiKey(rows[0].api_key_ciphertext, 'u1')).toBe(KEY)
    await noSecrets(res)
  })

  it('changes only the model without a key: keeps the stored ciphertext untouched', async () => {
    seed()
    const res = await PUT(put({ provider: 'anthropic', model: 'claude-c' }))
    expect(res.status).toBe(200)
    expect((await res.clone().json()).settings).toMatchObject({ provider: 'anthropic', model: 'claude-c', hasKey: true })
    expect(rows[0].api_key_ciphertext).toBe('v1:CIPHER-STORED')
    expect(rows[0].model).toBe('claude-c')
    await noSecrets(res)
  })

  it('writes only the caller\'s row, never another user\'s', async () => {
    seed({ user_id: 'u2', model: 'theirs' })
    expect((await PUT(put({ provider: 'anthropic', model: 'mine', apiKey: KEY }))).status).toBe(200)
    expect(rows.find(r => r.user_id === 'u2')!.model).toBe('theirs')
    expect(rows.find(r => r.user_id === 'u1')!.model).toBe('mine')
  })

  it.each([
    ['no row yet and no key', [], { provider: 'anthropic', model: 'm' }],
    ['a provider change without a key', ['anthropic'], { provider: 'opencode-go', model: 'm' }],
  ])('%s: 400 and nothing is stored', async (_, existing, body) => {
    if (existing.length) seed()
    const before = JSON.stringify(rows)
    const res = await PUT(put(body))
    expect(res.status).toBe(400)
    expect(await res.json()).toEqual({ error: 'Ingresá la API key del proveedor.' })
    expect(JSON.stringify(rows)).toBe(before)
  })

  it.each([
    ['an unknown provider', { provider: 'openai', model: 'm', apiKey: 'k' }, 'Proveedor desconocido.'],
    ['a missing provider', { model: 'm', apiKey: 'k' }, 'Proveedor desconocido.'],
    ['a provider that is not a string', { provider: 7, model: 'm', apiKey: 'k' }, 'Proveedor desconocido.'],
    ['an empty model', { provider: 'anthropic', model: '   ', apiKey: 'k' }, 'El modelo debe tener entre 1 y 200 caracteres.'],
    ['a missing model', { provider: 'anthropic', apiKey: 'k' }, 'El modelo debe tener entre 1 y 200 caracteres.'],
    ['a model over 200 chars', { provider: 'anthropic', model: 'm'.repeat(201), apiKey: 'k' }, 'El modelo debe tener entre 1 y 200 caracteres.'],
    ['a blank key', { provider: 'anthropic', model: 'm', apiKey: '   ' }, 'La API key debe tener entre 1 y 500 caracteres.'],
    ['a key over 500 chars', { provider: 'anthropic', model: 'm', apiKey: 'k'.repeat(501) }, 'La API key debe tener entre 1 y 500 caracteres.'],
    ['a key that is not a string', { provider: 'anthropic', model: 'm', apiKey: 5 }, 'La API key debe tener entre 1 y 500 caracteres.'],
  ])('%s is a 400 and stores nothing', async (_, body, error) => {
    const res = await PUT(put(body))
    expect(res.status).toBe(400)
    expect(await res.json()).toEqual({ error })
    expect(rows).toEqual([])
  })

  it('accepts exact boundaries: a 200-char model and a 500-char key', async () => {
    expect((await PUT(put({ provider: 'anthropic', model: 'm'.repeat(200), apiKey: 'k'.repeat(500) }))).status).toBe(200)
  })

  it('a body that is not JSON or not an object is a 400', async () => {
    for (const body of ['{"provider": ', 'null', '[]']) {
      const res = await PUT(put(body))
      expect(res.status).toBe(400)
    }
    expect(rows).toEqual([])
  })

  it('a body over 4 KB is a 400, by header or by size, and stores nothing', async () => {
    const big = JSON.stringify({ provider: 'anthropic', model: 'm', apiKey: 'k', pad: 'x'.repeat(5000) })
    for (const res of [await PUT(put({ provider: 'anthropic', model: 'm', apiKey: 'k' }, { 'content-length': '5000' })), await PUT(put(big))]) {
      expect(res.status).toBe(400)
    }
    expect(rows).toEqual([])
  })

  it('over 10 saves a minute is a 429 that stores nothing', async () => {
    mockRateLimit.mockResolvedValue(false)
    const res = await PUT(put({ provider: 'anthropic', model: 'm', apiKey: KEY }))
    expect(res.status).toBe(429)
    expect(await res.json()).toEqual({ error: TOO_MANY_REQUESTS })
    expect(mockRateLimit).toHaveBeenCalledWith('rl:ai-settings:u1', 10, 60)
    expect(rows).toEqual([])
  })

  it('a database failure is a generic 500 without the key', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {})
    dbError = { message: `boom ${KEY}` }
    const res = await PUT(put({ provider: 'anthropic', model: 'm', apiKey: KEY }))
    expect(res.status).toBe(500)
    await noSecrets(res)
  })
})

describe('DELETE /api/ai/settings', () => {
  it('removes the caller\'s row only, answers 204, and is idempotent', async () => {
    seed()
    seed({ user_id: 'u2' })
    const first = await DELETE()
    expect(first.status).toBe(204)
    expect(rows.map(r => r.user_id)).toEqual(['u2'])
    expect(calls).toContainEqual(['delete', 'eq', 'user_id', 'u1', '*'])
    expect((await DELETE()).status).toBe(204)
    expect(rows.map(r => r.user_id)).toEqual(['u2'])
  })
})
