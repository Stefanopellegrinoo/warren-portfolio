// T1 (odd/tasks/agent-cli.md S1, S2): personal agent tokens and the Supabase JWT the app mints
// for their owner. The JWT must pass the same signature check the Data API runs, so the test
// verifies it with real auth-js getClaims() against a JWKS holding only the public key.
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { createHash, generateKeyPairSync } from 'node:crypto'
import { AuthClient } from '@supabase/auth-js'

const lookups: string[] = []
let rows: Record<string, string> = {}
vi.mock('@/lib/supabase-server', () => ({
  createServiceClient: () => ({
    from: (table: string) => ({
      select: () => ({
        eq: (col: string, hash: string) => ({
          maybeSingle: async () => {
            lookups.push(`${table}.${col}=${hash}`)
            return { data: rows[hash] ? { user_id: rows[hash] } : null, error: null }
          },
        }),
      }),
    }),
  }),
}))

import { generateAgentToken, isAgentToken, cachedTokenOwner, lookupTokenOwner, mintAgentJwt, agentTokensConfigured } from '@/lib/agent-tokens'

const SUPABASE_URL = 'http://project.test'

function testKey(kid: string) {
  const { privateKey, publicKey } = generateKeyPairSync('ec', { namedCurve: 'P-256' })
  return {
    privateJwk: JSON.stringify({ ...privateKey.export({ format: 'jwk' }), kid }),
    publicJwk: { ...publicKey.export({ format: 'jwk' }), kid, alg: 'ES256', use: 'sig' },
  }
}

function verifier(keys: object[]) {
  const fetchStub = vi.fn(async (url: string) =>
    String(url).endsWith('/.well-known/jwks.json')
      ? new Response(JSON.stringify({ keys }), { status: 200 })
      : new Response(JSON.stringify({ message: 'unexpected Auth call' }), { status: 500 }))
  return new AuthClient({ url: `${SUPABASE_URL}/auth/v1`, persistSession: false, autoRefreshToken: false, fetch: fetchStub as unknown as typeof fetch })
}

const decode = (part: string) => JSON.parse(Buffer.from(part, 'base64url').toString())

beforeEach(() => {
  lookups.length = 0
  rows = {}
  vi.stubEnv('NEXT_PUBLIC_SUPABASE_URL', SUPABASE_URL)
})
afterEach(() => {
  vi.unstubAllEnvs()
  vi.useRealTimers()
})

describe('generateAgentToken', () => {
  it('returns wpt_ + 43 base64url chars, its SHA-256 hex hash and an 8-char display prefix', () => {
    const a = generateAgentToken()
    const b = generateAgentToken()

    expect(a.token).toMatch(/^wpt_[A-Za-z0-9_-]{43}$/)
    expect(Buffer.from(a.token.slice(4), 'base64url')).toHaveLength(32)
    expect(a.hash).toBe(createHash('sha256').update(a.token).digest('hex'))
    expect(a.prefix).toBe(a.token.slice(4, 12))
    expect(b.token).not.toBe(a.token)
  })
})

describe('isAgentToken', () => {
  it.each([
    ['too short', 'wpt_abc'],
    ['wrong prefix', `wpx_${'a'.repeat(43)}`],
    ['44 chars', `wpt_${'a'.repeat(44)}`],
    ['non-base64url char', `wpt_${'a'.repeat(42)}=`],
  ])('rejects a malformed token (%s)', (_label, token) => {
    expect(isAgentToken(token)).toBe(false)
  })

  it('accepts a generated token', () => {
    expect(isAgentToken(generateAgentToken().token)).toBe(true)
  })
})

describe('token owner lookup', () => {
  it('finds the owner by the token hash with the service-role client, then serves it from memory for 60 s', async () => {
    vi.useFakeTimers({ toFake: ['Date'] })
    const { token, hash } = generateAgentToken()
    rows[hash] = 'owner-1'

    expect(cachedTokenOwner(token)).toBeUndefined()
    expect(await lookupTokenOwner(token)).toBe('owner-1')
    expect(lookups).toEqual([`agent_tokens.token_hash=${hash}`])

    delete rows[hash] // revoked
    vi.advanceTimersByTime(59_000)
    expect(cachedTokenOwner(token)).toBe('owner-1')
    vi.advanceTimersByTime(2_000)
    expect(cachedTokenOwner(token)).toBeUndefined()
    expect(await lookupTokenOwner(token)).toBeNull()
  })

  it('does not cache a miss', async () => {
    const { token, hash } = generateAgentToken()

    expect(await lookupTokenOwner(token)).toBeNull()
    expect(cachedTokenOwner(token)).toBeUndefined()
    rows[hash] = 'owner-2'
    expect(await lookupTokenOwner(token)).toBe('owner-2')
    expect(lookups).toHaveLength(2)
  })
})

describe('mintAgentJwt', () => {
  it('mints an ES256 JWT for the owner that real supabase getClaims() accepts against the published JWKS', async () => {
    const { privateJwk, publicJwk } = testKey('standby-1')
    vi.stubEnv('SUPABASE_AGENT_JWK', privateJwk)

    const jwt = mintAgentJwt('owner-jwt-1')!
    const [head, body] = jwt.split('.')
    const { data, error } = await verifier([publicJwk]).getClaims(jwt)

    expect(error).toBeNull()
    expect(data?.claims.sub).toBe('owner-jwt-1')
    expect(decode(head)).toEqual({ alg: 'ES256', typ: 'JWT', kid: 'standby-1' })
    const claims = decode(body)
    expect(claims).toEqual({
      sub: 'owner-jwt-1', role: 'authenticated', aud: 'authenticated', iss: `${SUPABASE_URL}/auth/v1`,
      iat: expect.any(Number), exp: claims.iat + 600,
    })
    expect(Math.abs(claims.iat - Date.now() / 1000)).toBeLessThan(5)
  })

  it('is rejected by getClaims() when the JWKS does not hold its key', async () => {
    vi.stubEnv('SUPABASE_AGENT_JWK', testKey('standby-2').privateJwk)
    const other = testKey('standby-2').publicJwk

    const { data, error } = await verifier([other]).getClaims(mintAgentJwt('owner-jwt-2')!)

    expect(data).toBeNull()
    expect(error?.message).toBe('Invalid JWT signature')
  })

  it('reuses the JWT for the same user until 60 s before it expires', () => {
    vi.useFakeTimers({ toFake: ['Date'] })
    vi.stubEnv('SUPABASE_AGENT_JWK', testKey('standby-3').privateJwk)

    const first = mintAgentJwt('owner-jwt-3')
    vi.advanceTimersByTime(539_000)
    expect(mintAgentJwt('owner-jwt-3')).toBe(first)
    vi.advanceTimersByTime(2_000)
    expect(mintAgentJwt('owner-jwt-3')).not.toBe(first)
  })

  it.each([
    ['missing', undefined],
    ['not JSON', 'not-json'],
    ['without kid', JSON.stringify({ ...JSON.parse(testKey('x').privateJwk), kid: undefined })],
    ['a public key', JSON.stringify(testKey('x').publicJwk)],
  ])('returns null and reports not configured when the key is %s', (_label, value) => {
    if (value === undefined) vi.stubEnv('SUPABASE_AGENT_JWK', '')
    else vi.stubEnv('SUPABASE_AGENT_JWK', value)
    vi.spyOn(console, 'error').mockImplementation(() => {})

    expect(agentTokensConfigured()).toBe(false)
    expect(mintAgentJwt('owner-jwt-4')).toBeNull()
  })

  it('logs an unusable key once per value, not on every token request', () => {
    vi.stubEnv('SUPABASE_AGENT_JWK', '{not json, once')
    const log = vi.spyOn(console, 'error').mockImplementation(() => {})
    log.mockClear() // the spy is shared with the earlier tests of this file

    for (let i = 0; i < 3; i++) {
      expect(agentTokensConfigured()).toBe(false)
      expect(mintAgentJwt('owner-jwt-5')).toBeNull()
    }
    expect(log).toHaveBeenCalledTimes(1)

    // A changed value is parsed again (and logged again); a fixed one starts working.
    vi.stubEnv('SUPABASE_AGENT_JWK', '{not json, twice')
    expect(agentTokensConfigured()).toBe(false)
    expect(log).toHaveBeenCalledTimes(2)
    vi.stubEnv('SUPABASE_AGENT_JWK', testKey('fixed').privateJwk)
    expect(agentTokensConfigured()).toBe(true)
    expect(log).toHaveBeenCalledTimes(2)
  })
})
