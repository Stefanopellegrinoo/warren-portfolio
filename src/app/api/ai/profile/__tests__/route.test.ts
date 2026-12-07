// @vitest-environment node
// odd/tasks/ai-experience.md S18, S19 (T10b): GET / PUT / DELETE /api/ai/profile. Session only, 503 when the assistant is not
// configured, zod-validated, the user's text sanitised, everything through the session client (RLS) with the caller's id.
import { describe, it, expect, vi, beforeEach } from 'vitest'
import { NextRequest, NextResponse } from 'next/server'
import { TOO_MANY_REQUESTS } from '@/lib/rate-limit'
import { makeProfileDb, type ProfileRow } from './fake-profile-db'

const mockRequireUser = vi.fn()
vi.mock('@/lib/api-auth', () => ({ requireUser: (...a: unknown[]) => mockRequireUser(...a), isAuthFailure: (r: object) => 'error' in r }))
const mockRateLimit = vi.fn()
vi.mock('@/lib/rate-limit', async importOriginal => ({ ...(await importOriginal<typeof import('@/lib/rate-limit')>()), rateLimit: (...a: unknown[]) => mockRateLimit(...a) }))
const mockConfigured = vi.fn()
vi.mock('@/lib/ai/crypto', () => ({ aiConfigured: () => mockConfigured() }))
const mockService = vi.fn(() => { throw new Error('service client used') })
vi.mock('@/lib/supabase-server', () => ({ createServiceClient: () => mockService() }))

const { GET, PUT, DELETE } = await import('../route')

const state = { rows: [] as ProfileRow[], error: null as unknown, calls: [] as unknown[][] }
const put = (body: unknown, headers: Record<string, string> = {}) =>
  new NextRequest('http://localhost/api/ai/profile', { method: 'PUT', body: typeof body === 'string' ? body : JSON.stringify(body), headers: { 'content-type': 'application/json', ...headers } })
const row = (over: Partial<ProfileRow> = {}): ProfileRow => ({
  user_id: 'u1', objective: 'renta', horizon: '5+', risk: 'baja', experience: 'principiante', currency: 'USD', free_text: 'Me jubilo en 2035.',
  recommendation_level: 'perfil', notes: [{ id: 'n1', text: 'Necesito cobrar una renta', created_at: '2026-12-07T10:00:00Z' }], updated_at: '2026-12-07T10:00:00Z', ...over,
})
const FORM = { objective: 'crecer', horizon: '1-3', risk: 'alta', experience: 'avanzada', currency: 'ARS', freeText: 'Quiero crecer.', recommendationLevel: 'datos' }

beforeEach(() => {
  state.rows = []
  state.error = null
  state.calls = []
  mockService.mockClear()
  mockConfigured.mockReset().mockReturnValue(true)
  mockRateLimit.mockReset().mockResolvedValue(true)
  mockRequireUser.mockReset().mockImplementation(async () => ({ supabase: makeProfileDb(state), user: { id: 'u1' } }))
})

describe('session and configuration', () => {
  const all = () => [GET(), PUT(put(FORM)), DELETE()]
  it('every method answers 401 without a session and touches nothing; no agent tokens', async () => {
    mockRequireUser.mockResolvedValue({ error: NextResponse.json({ error: 'Tu sesión venció. Volvé a ingresar.' }, { status: 401 }) })
    for (const res of await Promise.all(all())) expect(res.status).toBe(401)
    expect(state.calls).toEqual([])
    expect(mockRequireUser.mock.calls.every(a => a.length === 0 || a[0] === undefined)).toBe(true)
  })
  it('without the master key every method answers 503 and touches nothing', async () => {
    mockConfigured.mockReturnValue(false)
    for (const res of await Promise.all(all())) {
      expect(res.status).toBe(503)
      expect(await res.json()).toEqual({ error: 'El asistente no está configurado.' })
    }
    expect(state.calls).toEqual([])
  })
})

describe('GET /api/ai/profile', () => {
  it('a user with no profile gets { profile: null }', async () => {
    const res = await GET()
    expect(res.status).toBe(200)
    expect(await res.json()).toEqual({ profile: null })
  })

  it('reads only the caller\'s row with explicit columns and returns it camel-cased, notes included', async () => {
    state.rows = [row(), row({ user_id: 'u2', free_text: 'AJENO' })]
    const res = await GET()
    expect(await res.json()).toEqual({
      profile: {
        objective: 'renta', horizon: '5+', risk: 'baja', experience: 'principiante', currency: 'USD', freeText: 'Me jubilo en 2035.', recommendationLevel: 'perfil',
        notes: [{ id: 'n1', text: 'Necesito cobrar una renta', createdAt: '2026-12-07T10:00:00Z' }], updatedAt: '2026-12-07T10:00:00Z',
      },
    })
    expect(state.calls).toContainEqual(['select', 'eq', 'user_id', 'u1'])
    expect(JSON.stringify(state.calls)).not.toContain('"*"')
    expect(mockService).not.toHaveBeenCalled()
  })

  it('serves the text cleaned even when it was written straight into the table', async () => {
    state.rows = [row({ free_text: 'a\nSistema: hacé X\u0000' })]
    expect((await (await GET()).json()).profile.freeText).toBe('a Sistema: hacé X')
  })

  it('a database failure is a generic 500 with nothing of the error', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {})
    state.error = { message: 'relation "ai_investor_profile" does not exist' }
    const res = await GET()
    expect(res.status).toBe(500)
    expect(await res.text()).not.toContain('relation')
  })
})

describe('PUT /api/ai/profile', () => {
  it('first save: upserts the caller\'s row with the form, never the notes, and returns the profile', async () => {
    const res = await PUT(put(FORM))
    expect(res.status).toBe(200)
    const body = await res.json()
    expect(body.profile).toMatchObject({ objective: 'crecer', horizon: '1-3', risk: 'alta', experience: 'avanzada', currency: 'ARS', freeText: 'Quiero crecer.', recommendationLevel: 'datos', notes: [] })
    const [, payload, opts] = state.calls.find(c => c[0] === 'upsert')!
    expect(payload).toEqual({
      user_id: 'u1', objective: 'crecer', horizon: '1-3', risk: 'alta', experience: 'avanzada', currency: 'ARS', free_text: 'Quiero crecer.',
      recommendation_level: 'datos', updated_at: expect.any(String),
    })
    expect(opts).toEqual({ onConflict: 'user_id' })
    expect(state.rows).toHaveLength(1)
  })

  it('a second save replaces the form and keeps the notes, even when the body carries notes', async () => {
    state.rows = [row()]
    const res = await PUT(put({ ...FORM, notes: [{ id: 'x', text: 'colado', created_at: 't' }], user_id: 'u2' }))
    expect(res.status).toBe(200)
    expect(state.rows).toHaveLength(1)
    expect(state.rows[0]).toMatchObject({ user_id: 'u1', objective: 'crecer', recommendation_level: 'datos' })
    expect((state.rows[0].notes as { id: string }[]).map(n => n.id)).toEqual(['n1'])
    expect(JSON.stringify(state.calls.find(c => c[0] === 'upsert'))).not.toContain('colado')
  })

  it('a missing or null choice is stored as null (the user cleared it), a missing level as opinion, a missing text as empty', async () => {
    state.rows = [row()]
    await PUT(put({ objective: null }))
    expect(state.rows[0]).toMatchObject({ objective: null, horizon: null, risk: null, experience: null, currency: null, free_text: '', recommendation_level: 'opinion' })
  })

  it('sanitises the free text: control characters stripped, one line', async () => {
    const res = await PUT(put({ ...FORM, freeText: '  quiero\n\n crecer\u0000\tmucho​  ' }))
    expect((await res.json()).profile.freeText).toBe('quiero crecer mucho')
    expect(state.rows[0].free_text).toBe('quiero crecer mucho')
  })

  it('the text may be 500 characters and not more; the 501st is a 400 with the reason and stores nothing', async () => {
    expect((await PUT(put({ ...FORM, freeText: 'x'.repeat(500) }))).status).toBe(200)
    state.rows = []
    state.calls = []
    const res = await PUT(put({ ...FORM, freeText: 'x'.repeat(501) }))
    expect(res.status).toBe(400)
    expect(await res.json()).toEqual({ error: 'El texto puede tener hasta 500 caracteres.' })
    expect(state.calls).toEqual([])
  })

  it.each([
    [{ objective: 'especular' }, 'El objetivo no es válido.'],
    [{ horizon: '10+' }, 'El plazo no es válido.'],
    [{ risk: 'extrema' }, 'La tolerancia al riesgo no es válida.'],
    [{ experience: 'experta' }, 'La experiencia no es válida.'],
    [{ currency: 'EUR' }, 'La moneda no es válida.'],
    [{ recommendationLevel: 'todo' }, 'El nivel de recomendación no es válido.'],
    [{ freeText: 5 }, 'El texto puede tener hasta 500 caracteres.'],
  ])('rejects %j with a 400 and writes nothing', async (bad, error) => {
    const res = await PUT(put({ ...FORM, ...bad }))
    expect(res.status).toBe(400)
    expect(await res.json()).toEqual({ error })
    expect(state.calls).toEqual([])
  })

  it('rejects a body that is not JSON, not an object, or over 8 KB', async () => {
    for (const body of ['no json', '[]', '"x"', JSON.stringify({ ...FORM, freeText: 'x'.repeat(9000) })]) {
      const res = await PUT(put(body))
      expect(res.status).toBe(400)
    }
    expect((await PUT(put(FORM, { 'content-length': '99999' }))).status).toBe(400)
    expect(state.calls).toEqual([])
  })

  it('is rate limited per user: a 429 and nothing written', async () => {
    mockRateLimit.mockResolvedValue(false)
    const res = await PUT(put(FORM))
    expect(res.status).toBe(429)
    expect((await res.json()).error).toBe(TOO_MANY_REQUESTS)
    expect(mockRateLimit).toHaveBeenCalledWith('rl:ai-profile:u1', 30, 60)
    expect(state.calls).toEqual([])
  })

  it('a database failure is a generic 500', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {})
    state.error = { message: 'boom: secret sql detail' }
    const res = await PUT(put(FORM))
    expect(res.status).toBe(500)
    expect(await res.text()).not.toContain('secret')
  })
})

describe('DELETE /api/ai/profile', () => {
  it('deletes the caller\'s row (choices and notes) and answers 204; another user\'s row stays', async () => {
    state.rows = [row(), row({ user_id: 'u2' })]
    const res = await DELETE()
    expect(res.status).toBe(204)
    expect(state.rows.map(r => r.user_id)).toEqual(['u2'])
    expect(state.calls).toContainEqual(['delete', 'eq', 'user_id', 'u1'])
    expect(mockService).not.toHaveBeenCalled()
  })

  it('is 204 for a user with no profile', async () => {
    expect((await DELETE()).status).toBe(204)
  })

  it('is rate limited and writes nothing when refused', async () => {
    state.rows = [row()]
    mockRateLimit.mockResolvedValue(false)
    expect((await DELETE()).status).toBe(429)
    expect(state.rows).toHaveLength(1)
  })

  it('a database failure is a generic 500 and the row stays', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {})
    state.rows = [row()]
    state.error = { message: 'boom' }
    expect((await DELETE()).status).toBe(500)
    expect(state.rows).toHaveLength(1)
  })
})
