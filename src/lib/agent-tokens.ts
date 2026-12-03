// Personal agent tokens (odd/tasks/agent-cli.md S1, S2). Only the SHA-256 of a token is stored;
// a request with a token is served with a short-lived Supabase JWT minted here for its owner,
// signed with a key imported into the project as standby, so RLS stays the only barrier.
import { createHash, createPrivateKey, randomBytes, sign, type KeyObject } from 'node:crypto'
import { createServiceClient } from '@/lib/supabase-server'

const TOKEN_FORMAT = /^wpt_[A-Za-z0-9_-]{43}$/
const OWNER_TTL_MS = 60_000
const JWT_LIFETIME_SEC = 600
const JWT_RENEW_BEFORE_SEC = 60

export const isAgentToken = (token: string) => TOKEN_FORMAT.test(token)

export const hashAgentToken = (token: string) => createHash('sha256').update(token).digest('hex')

/** A new token: the value is shown to its owner once; only the hash and the prefix are stored. */
export function generateAgentToken() {
  const token = `wpt_${randomBytes(32).toString('base64url')}`
  return { token, hash: hashAgentToken(token), prefix: token.slice(4, 12) }
}

// ponytail: in-process cache, so a revoked token keeps working for up to 60 s; move it to a
// shared cache (Redis) if the app ever runs more than one instance.
const owners = new Map<string, { userId: string; until: number }>()

/** The owner of a token looked up in the last 60 s, without touching the database. */
export function cachedTokenOwner(token: string): string | undefined {
  const hash = hashAgentToken(token)
  const hit = owners.get(hash)
  if (hit && hit.until > Date.now()) return hit.userId
  owners.delete(hash)
}

/** The owner of a token from the database (service role: no session to read with); misses are not cached. */
export async function lookupTokenOwner(token: string): Promise<string | null> {
  const hash = hashAgentToken(token)
  const { data, error } = await createServiceClient().from('agent_tokens').select('user_id').eq('token_hash', hash).maybeSingle()
  if (error) throw error
  if (!data) return null
  owners.set(hash, { userId: data.user_id, until: Date.now() + OWNER_TTL_MS })
  return data.user_id
}

interface Signer { key: KeyObject; kid: string }
// Memoized per env value, including an unusable one, so it logs once per process, not per request.
let parsed: { raw: string; signer: Signer | null } | null = null

/** The private ES256 JWK in SUPABASE_AGENT_JWK, parsed once per value; null when absent or unusable. */
function signingKey(): Signer | null {
  const raw = process.env.SUPABASE_AGENT_JWK
  if (!raw) return null
  if (parsed?.raw === raw) return parsed.signer
  try {
    const jwk = JSON.parse(raw)
    if (jwk.kty !== 'EC' || jwk.crv !== 'P-256' || !jwk.d || typeof jwk.kid !== 'string' || !jwk.kid) {
      throw new Error('not a private EC P-256 JWK with a kid')
    }
    parsed = { raw, signer: { key: createPrivateKey({ key: jwk, format: 'jwk' }), kid: jwk.kid } }
  } catch (err) {
    console.error('[agent-tokens] SUPABASE_AGENT_JWK unusable:', err instanceof Error ? err.message : err)
    parsed = { raw, signer: null }
  }
  return parsed.signer
}

export const agentTokensConfigured = () => signingKey() !== null

const jwts = new Map<string, { jwt: string; exp: number; signer: Signer }>()

/** A 10-minute Supabase JWT for the user, reused until 60 s before it expires; null without a key. */
export function mintAgentJwt(userId: string): string | null {
  const key = signingKey()
  if (!key) return null
  const iat = Math.floor(Date.now() / 1000)
  const hit = jwts.get(userId)
  if (hit && hit.signer === key && hit.exp - JWT_RENEW_BEFORE_SEC > iat) return hit.jwt

  const exp = iat + JWT_LIFETIME_SEC
  const part = (o: Record<string, unknown>) => Buffer.from(JSON.stringify(o)).toString('base64url')
  const head = part({ alg: 'ES256', typ: 'JWT', kid: key.kid })
  const body = part({ sub: userId, role: 'authenticated', aud: 'authenticated', iss: `${process.env.NEXT_PUBLIC_SUPABASE_URL}/auth/v1`, iat, exp })
  const sig = sign('sha256', Buffer.from(`${head}.${body}`), { key: key.key, dsaEncoding: 'ieee-p1363' }).toString('base64url')
  const jwt = `${head}.${body}.${sig}`
  jwts.set(userId, { jwt, exp, signer: key })
  return jwt
}
