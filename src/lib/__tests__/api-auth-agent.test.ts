// T1 (odd/tasks/agent-cli.md S2, S3): requireUser({ agentRead: true }) serves a personal token
// with a Supabase client authorized by a JWT the app minted for the token's owner; every other
// call ignores the Authorization header and keeps the cookie session path.
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { generateKeyPairSync } from 'node:crypto'

let reqHeaders = new Headers()
vi.mock('next/headers', () => ({ headers: () => reqHeaders }))

const getClaims = vi.fn()
let rows: Record<string, string> = {}
let lookupError: unknown = null
const lookups = vi.fn()
vi.mock('@/lib/supabase-server', () => ({
  createServerClientInstance: () => ({ auth: { getClaims } }),
  createServiceClient: () => ({
    from: () => ({ select: () => ({ eq: (_c: string, hash: string) => ({
      maybeSingle: async () => {
        lookups(hash)
        if (lookupError) return { data: null, error: lookupError }
        return { data: rows[hash] ? { user_id: rows[hash] } : null, error: null }
      },
    }) }) }),
  }),
}))

const rateLimit = vi.fn()
vi.mock('@/lib/rate-limit', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/lib/rate-limit')>()),
  rateLimit: (...a: unknown[]) => rateLimit(...a),
}))

const createClient = vi.fn()
vi.mock('@supabase/supabase-js', async (importOriginal) => {
  const real = await importOriginal<typeof import('@supabase/supabase-js')>()
  return { ...real, createClient: (...a: Parameters<typeof real.createClient>) => { createClient(...a); return real.createClient(...a) } }
})

import { requireUser, isAuthFailure, SESSION_EXPIRED } from '@/lib/api-auth'
import { generateAgentToken } from '@/lib/agent-tokens'

const SUPABASE_URL = 'http://project.test'
const KID = 'agent-standby'
const privateJwk = JSON.stringify({ ...generateKeyPairSync('ec', { namedCurve: 'P-256' }).privateKey.export({ format: 'jwk' }), kid: KID })

const decode = (part: string) => JSON.parse(Buffer.from(part, 'base64url').toString())

function tokenOf(owner: string | null) {
  const t = generateAgentToken()
  if (owner) rows[t.hash] = owner
  return t
}

function send(token: string, extra: Record<string, string> = {}) {
  reqHeaders = new Headers({ authorization: `Bearer ${token}`, 'cf-connecting-ip': '203.0.113.7', ...extra })
}

async function failure(result: Awaited<ReturnType<typeof requireUser>>) {
  expect(isAuthFailure(result)).toBe(true)
  if (!isAuthFailure(result)) throw new Error('expected a failure')
  return { status: result.error.status, body: await result.error.json() }
}

beforeEach(() => {
  rows = {}
  lookupError = null
  reqHeaders = new Headers()
  lookups.mockReset()
  createClient.mockReset()
  getClaims.mockReset().mockResolvedValue({ data: null, error: null })
  rateLimit.mockReset().mockResolvedValue(true)
  vi.stubEnv('NEXT_PUBLIC_SUPABASE_URL', SUPABASE_URL)
  vi.stubEnv('NEXT_PUBLIC_SUPABASE_ANON_KEY', 'anon-key')
  vi.stubEnv('SUPABASE_AGENT_JWK', privateJwk)
})
afterEach(() => {
  vi.unstubAllEnvs()
  vi.unstubAllGlobals()
  vi.useRealTimers()
})

describe('requireUser({ agentRead: true }) with a personal token', () => {
  it("returns the owner's id and an anon-key client whose requests carry the minted owner JWT", async () => {
    const { token } = tokenOf('owner-a')
    send(token)

    const result = await requireUser({ agentRead: true })

    expect(isAuthFailure(result)).toBe(false)
    if (isAuthFailure(result)) return
    expect(result.user).toEqual({ id: 'owner-a' })
    expect(getClaims).not.toHaveBeenCalled()
    expect(createClient).toHaveBeenCalledTimes(1)
    const [url, key, options] = createClient.mock.calls[0]
    expect([url, key]).toEqual([SUPABASE_URL, 'anon-key'])
    expect(options.auth).toEqual({ persistSession: false, autoRefreshToken: false, detectSessionInUrl: false })
    const jwt = options.global.headers.Authorization.replace(/^Bearer /, '')
    const [head, body] = jwt.split('.')
    expect(decode(head)).toEqual({ alg: 'ES256', typ: 'JWT', kid: KID })
    expect(decode(body)).toMatchObject({ sub: 'owner-a', role: 'authenticated', aud: 'authenticated' })

    // What actually reaches PostgREST: the minted JWT, not the anon key.
    const fetchStub = vi.fn(async () => new Response('[]', { status: 200, headers: { 'content-type': 'application/json' } }))
    vi.stubGlobal('fetch', fetchStub)
    await result.supabase.from('transactions').select('*')
    const sent = new Headers((fetchStub.mock.calls[0] as unknown as [string, RequestInit])[1].headers)
    expect(sent.get('authorization')).toBe(`Bearer ${jwt}`)
    expect(sent.get('apikey')).toBe('anon-key')

    expect(rateLimit).toHaveBeenCalledWith('rl:agent-ip:203.0.113.7', 60, 60)
    expect(rateLimit).toHaveBeenCalledWith('rl:user:owner-a', 300, 60)
  })

  it('serves a token seen in the last 60 s from memory: no lookup and no per-IP charge', async () => {
    const { token } = tokenOf('owner-b')
    send(token)
    await requireUser({ agentRead: true })
    rateLimit.mockClear()

    const result = await requireUser({ agentRead: true })

    expect(isAuthFailure(result)).toBe(false)
    expect(lookups).toHaveBeenCalledTimes(1)
    expect(rateLimit.mock.calls).toEqual([['rl:user:owner-b', 300, 60]])
  })

  it.each([
    ['unknown', () => tokenOf(null).token],
    ['malformed', () => 'wpt_short'],
  ])('answers 401 to an %s token', async (label, make) => {
    send(make())

    expect(await failure(await requireUser({ agentRead: true }))).toEqual({ status: 401, body: { error: 'Token inválido o revocado.' } })
    if (label === 'malformed') expect(lookups).not.toHaveBeenCalled()
    expect(getClaims).not.toHaveBeenCalled()
  })

  it('answers 401 to a revoked token once its 60 s in memory are over', async () => {
    vi.useFakeTimers({ toFake: ['Date'] })
    const { token, hash } = tokenOf('owner-c')
    send(token)
    expect(isAuthFailure(await requireUser({ agentRead: true }))).toBe(false)

    delete rows[hash]
    vi.advanceTimersByTime(61_000)

    expect(await failure(await requireUser({ agentRead: true }))).toEqual({ status: 401, body: { error: 'Token inválido o revocado.' } })
  })

  it.each([['missing', ''], ['unparsable', '{not json']])('answers 503 when the signing key is %s', async (_label, value) => {
    vi.stubEnv('SUPABASE_AGENT_JWK', value)
    vi.spyOn(console, 'error').mockImplementation(() => {})
    send(tokenOf('owner-d').token)

    expect(await failure(await requireUser({ agentRead: true }))).toEqual({ status: 503, body: { error: 'Los tokens de agente no están configurados.' } })
    expect(createClient).not.toHaveBeenCalled()
  })

  it.each([
    ['a database error', { message: 'connection terminated', code: '08006' }],
    ['migration 056 not applied', { message: 'Could not find the table \'public.agent_tokens\' in the schema cache', code: 'PGRST205' }],
  ])('answers 503, never 401, when the token owner lookup fails (%s), logging without the token', async (_label, error) => {
    lookupError = error
    const { token } = tokenOf('owner-h')
    send(token)
    const log = vi.spyOn(console, 'error').mockImplementation(() => {})

    expect(await failure(await requireUser({ agentRead: true }))).toEqual({
      status: 503,
      body: { error: 'No pudimos verificar el token. Probá de nuevo en un rato.' },
    })
    expect(createClient).not.toHaveBeenCalled()
    expect(rateLimit).not.toHaveBeenCalledWith('rl:user:owner-h', 300, 60)
    expect(log).toHaveBeenCalled()
    expect(JSON.stringify(log.mock.calls)).not.toContain(token)
    expect(JSON.stringify(log.mock.calls)).toContain((error as { message: string }).message)
  })

  it('applies the same per-user limit as a session (429)', async () => {
    send(tokenOf('owner-e').token)
    rateLimit.mockImplementation(async (key: string) => key !== 'rl:user:owner-e')

    expect((await failure(await requireUser({ agentRead: true }))).status).toBe(429)
    expect(createClient).not.toHaveBeenCalled()
  })

  it('limits lookups that miss the cache per IP, taking the first x-forwarded-for without cf-connecting-ip', async () => {
    reqHeaders = new Headers({ authorization: `Bearer ${tokenOf('owner-f').token}`, 'x-forwarded-for': '198.51.100.9, 10.0.0.1' })
    rateLimit.mockResolvedValue(false)

    expect((await failure(await requireUser({ agentRead: true }))).status).toBe(429)
    expect(rateLimit).toHaveBeenCalledWith('rl:agent-ip:198.51.100.9', 60, 60)
    expect(lookups).not.toHaveBeenCalled()
  })
})

describe('the cookie session path is unchanged', () => {
  it('ignores a token on a route without the option: 401 without a cookie, nothing looked up', async () => {
    send(tokenOf('owner-g').token)

    expect(await failure(await requireUser())).toEqual({ status: 401, body: { error: SESSION_EXPIRED } })
    expect(getClaims).toHaveBeenCalled()
    expect(lookups).not.toHaveBeenCalled()
    expect(createClient).not.toHaveBeenCalled()
  })

  it('serves the cookie session on an opted-in route when there is no Bearer token', async () => {
    getClaims.mockResolvedValue({ data: { claims: { sub: 'session-user' } }, error: null })

    const result = await requireUser({ agentRead: true })

    expect(isAuthFailure(result)).toBe(false)
    if (!isAuthFailure(result)) expect(result.user).toEqual({ id: 'session-user' })
    expect(createClient).not.toHaveBeenCalled()
  })

  it('treats a non-token Bearer header on an opted-in route as the cookie path (401 without a cookie)', async () => {
    send('some.other.jwt')

    expect(await failure(await requireUser({ agentRead: true }))).toEqual({ status: 401, body: { error: SESSION_EXPIRED } })
    expect(lookups).not.toHaveBeenCalled()
  })
})
