// S1 (odd/tasks/agent-cli.md): token management, browser session only.
import { createHash } from 'node:crypto'
import { NextRequest, NextResponse } from 'next/server'
import { beforeEach, describe, expect, it, vi } from 'vitest'

const mockRequireUser = vi.fn()
vi.mock('@/lib/api-auth', () => ({
  requireUser: (...a: unknown[]) => mockRequireUser(...a),
  isAuthFailure: (r: object) => 'error' in r,
}))
const mockServiceFrom = vi.fn()
vi.mock('@/lib/supabase-server', () => ({ createServiceClient: () => ({ from: mockServiceFrom }) }))

import { GET, POST } from '../route'
import { DELETE } from '../[id]/route'

/** A thenable query builder that records every call and resolves to `result`. */
function query(result: unknown) {
  const calls: [string, unknown[]][] = []
  const builder: object = new Proxy({}, {
    get: (_t, prop) => prop === 'then'
      ? (ok: (v: unknown) => unknown, ko: (e: unknown) => unknown) => Promise.resolve(result).then(ok, ko)
      : (...args: unknown[]) => { calls.push([String(prop), args]); return builder },
  })
  return { builder, calls }
}

const USER = 'aaaaaaaa-0000-0000-0000-000000000001'
const ID = '11111111-1111-4111-8111-111111111111' // an RFC 4122 v4, as gen_random_uuid() makes
const ROW = { id: ID, name: 'Claude', prefix: 'abcdEFGH', created_at: '2026-12-02T12:00:00Z' }
const NAME_ERROR = 'El nombre debe tener entre 1 y 60 caracteres.'
const NOT_FOUND = 'No encontramos ese token.'
let sessionFrom: ReturnType<typeof vi.fn>

const signedIn = () => {
  sessionFrom = vi.fn()
  mockRequireUser.mockResolvedValue({ supabase: { from: sessionFrom }, user: { id: USER } })
}
const signedOut = () => mockRequireUser.mockResolvedValue({ error: NextResponse.json({ error: 'No autenticado' }, { status: 401 }) })
const post = (body: string) => POST(new NextRequest('http://localhost/api/agent-tokens', {
  method: 'POST', headers: { 'content-type': 'application/json' }, body,
}))
const del = (id: string) => DELETE(new NextRequest(`http://localhost/api/agent-tokens/${id}`, { method: 'DELETE' }), { params: { id } })

beforeEach(() => {
  mockRequireUser.mockReset()
  mockServiceFrom.mockReset()
  vi.spyOn(console, 'error').mockImplementation(() => {})
})

describe('session only', () => {
  it('every handler authenticates without accepting a token', async () => {
    signedOut()
    for (const res of [await GET(), await post('{"name":"x"}'), await del(ID)]) expect(res.status).toBe(401)
    expect(mockRequireUser).toHaveBeenCalledTimes(3)
    for (const call of mockRequireUser.mock.calls) expect(call).toEqual([])
    expect(mockServiceFrom).not.toHaveBeenCalled()
  })
})

describe('GET /api/agent-tokens', () => {
  it('lists the own tokens without their hash, newest first', async () => {
    signedIn()
    const q = query({ data: [ROW], error: null })
    sessionFrom.mockReturnValue(q.builder)
    const res = await GET()
    expect(res.status).toBe(200)
    expect(await res.json()).toEqual({ tokens: [ROW] })
    expect(sessionFrom).toHaveBeenCalledWith('agent_tokens')
    expect(q.calls).toEqual([
      ['select', ['id, name, prefix, created_at']],
      ['eq', ['user_id', USER]],
      ['order', ['created_at', { ascending: false }]],
    ])
  })

  it('a database error is a generic 500', async () => {
    signedIn()
    sessionFrom.mockReturnValue(query({ data: null, error: { message: 'relation does not exist' } }).builder)
    const res = await GET()
    expect(res.status).toBe(500)
    expect(await res.json()).toEqual({ error: 'No se pudo completar la operación' })
  })
})

describe('POST /api/agent-tokens', () => {
  it('creates a token, returns its value once and stores only its hash', async () => {
    signedIn()
    const q = query({ data: ROW, error: null })
    mockServiceFrom.mockReturnValue(q.builder)
    const res = await post(JSON.stringify({ name: '  Claude  ' }))
    expect(res.status).toBe(201)
    const body = await res.json()
    expect(body.token).toMatch(/^wpt_[A-Za-z0-9_-]{43}$/)
    expect(body).toEqual({ ...ROW, token: body.token })
    expect(mockServiceFrom).toHaveBeenCalledWith('agent_tokens')
    expect(sessionFrom).not.toHaveBeenCalled()
    const [insert, select, single] = q.calls
    expect(insert).toEqual(['insert', [{
      user_id: USER,
      name: 'Claude',
      prefix: body.token.slice(4, 12),
      token_hash: createHash('sha256').update(body.token).digest('hex'),
    }]])
    expect(JSON.stringify(insert)).not.toContain(body.token)
    expect(select).toEqual(['select', ['id, name, prefix, created_at']])
    expect(single).toEqual(['single', []])
  })

  it('every token is different', async () => {
    signedIn()
    mockServiceFrom.mockImplementation(() => query({ data: ROW, error: null }).builder)
    const a = await (await post('{"name":"a"}')).json()
    const b = await (await post('{"name":"b"}')).json()
    expect(a.token).not.toBe(b.token)
  })

  it('accepts a 60-char name', async () => {
    signedIn()
    const q = query({ data: ROW, error: null })
    mockServiceFrom.mockReturnValue(q.builder)
    expect((await post(JSON.stringify({ name: 'x'.repeat(60) }))).status).toBe(201)
    expect((q.calls[0][1][0] as { name: string }).name).toBe('x'.repeat(60))
  })

  it.each([
    ['missing', '{}'],
    ['empty', '{"name":""}'],
    ['blank', '{"name":"   "}'],
    ['61 chars', JSON.stringify({ name: 'x'.repeat(61) })],
    ['not a string', '{"name":123}'],
    ['null body', 'null'],
  ])('rejects a %s name without creating anything', async (_case, body) => {
    signedIn()
    const res = await post(body)
    expect(res.status).toBe(400)
    expect(await res.json()).toEqual({ error: NAME_ERROR })
    expect(mockServiceFrom).not.toHaveBeenCalled()
  })

  it('rejects a body that is not JSON', async () => {
    signedIn()
    const res = await post('name=x')
    expect(res.status).toBe(400)
    expect(await res.json()).toEqual({ error: 'No se pudo leer el pedido. Recargá la página y probá de nuevo.' })
    expect(mockServiceFrom).not.toHaveBeenCalled()
  })

  it('a database error is a generic 500 and leaks no token', async () => {
    signedIn()
    mockServiceFrom.mockReturnValue(query({ data: null, error: { message: 'duplicate key' } }).builder)
    const res = await post('{"name":"x"}')
    expect(res.status).toBe(500)
    expect(await res.json()).toEqual({ error: 'No se pudo completar la operación' })
  })
})

describe('DELETE /api/agent-tokens/[id]', () => {
  it('revokes an own token with the session client', async () => {
    signedIn()
    const q = query({ data: [{ id: ID }], error: null })
    sessionFrom.mockReturnValue(q.builder)
    const res = await del(ID)
    expect(res.status).toBe(204)
    expect(await res.text()).toBe('')
    expect(sessionFrom).toHaveBeenCalledWith('agent_tokens')
    expect(q.calls).toEqual([
      ['delete', []],
      ['eq', ['id', ID]],
      ['eq', ['user_id', USER]],
      ['select', ['id']],
    ])
    expect(mockServiceFrom).not.toHaveBeenCalled()
  })

  it('another user\'s or an unknown token is a 404', async () => {
    signedIn()
    sessionFrom.mockReturnValue(query({ data: [], error: null }).builder)
    const res = await del(ID)
    expect(res.status).toBe(404)
    expect(await res.json()).toEqual({ error: NOT_FOUND })
  })

  it('an id that is not a UUID is a 404 without a query', async () => {
    signedIn()
    const res = await del('not-a-uuid')
    expect(res.status).toBe(404)
    expect(await res.json()).toEqual({ error: NOT_FOUND })
    expect(sessionFrom).not.toHaveBeenCalled()
  })

  it('a database error is a generic 500', async () => {
    signedIn()
    sessionFrom.mockReturnValue(query({ data: null, error: { message: 'boom' } }).builder)
    const res = await del(ID)
    expect(res.status).toBe(500)
    expect(await res.json()).toEqual({ error: 'No se pudo completar la operación' })
  })
})
