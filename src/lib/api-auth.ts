import { NextResponse } from 'next/server'
import { headers } from 'next/headers'
import { createServerClientInstance } from '@/lib/supabase-server'
import { clientIp, rateLimit, tooManyRequests } from '@/lib/rate-limit'
import { agentTokensConfigured, cachedTokenOwner, isAgentToken, lookupTokenOwner, mintAgentJwt } from '@/lib/agent-tokens'
import { createClient, isAuthRetryableFetchError, type SupabaseClient } from '@supabase/supabase-js'

// Global budget per user across every authenticated route (S5).
const USER_LIMIT = 300
const USER_WINDOW_SEC = 60
// Token lookups that miss the in-memory cache, per caller IP (odd/tasks/agent-cli.md S2).
const AGENT_IP_LIMIT = 60
const AGENT_IP_WINDOW_SEC = 60

/** The 401 every authenticated route answers when there is no valid session. */
export const SESSION_EXPIRED = 'Tu sesión venció. Volvé a ingresar.'

interface AuthSuccess {
  supabase: SupabaseClient
  /** The verified JWT's subject: every route only needs the id. */
  user: { id: string }
}

interface AuthFailure {
  error: NextResponse
}

// What getClaims() throws (instead of returning) for a JWT that is expired or malformed: a bad
// session. Anything else it throws (an SDK or WebCrypto failure) is a server fault, not a logout.
const BAD_JWT = new Set(['JWT has expired', 'Missing exp claim', 'Invalid alg claim'])

function badJwtAsUnauthorized(err: unknown): { data: null; error: { message: string; status: number } } {
  const malformed = err instanceof SyntaxError || (typeof DOMException !== 'undefined' && err instanceof DOMException)
  if (malformed || (err instanceof Error && BAD_JWT.has(err.message))) {
    return { data: null, error: { message: (err as Error).message, status: 401 } }
  }
  throw err
}

/**
 * A personal agent token (odd/tasks/agent-cli.md S2): served with an anon-key client authorized by
 * a JWT minted for the token's owner, so the owner's RLS applies exactly as with a session.
 */
async function requireAgent(token: string, reqHeaders: Headers): Promise<AuthSuccess | AuthFailure> {
  const invalid = { error: NextResponse.json({ error: 'Token inválido o revocado.' }, { status: 401 }) }
  const notConfigured = { error: NextResponse.json({ error: 'Los tokens de agente no están configurados.' }, { status: 503 }) }
  if (!isAgentToken(token)) return invalid
  if (!agentTokensConfigured()) return notConfigured

  let userId = cachedTokenOwner(token)
  if (!userId) {
    const ip = clientIp({ headers: reqHeaders } as Request)
    if (!(await rateLimit(`rl:agent-ip:${ip}`, AGENT_IP_LIMIT, AGENT_IP_WINDOW_SEC))) return { error: tooManyRequests(AGENT_IP_WINDOW_SEC) }
    try {
      userId = (await lookupTokenOwner(token)) ?? undefined
    } catch (err) {
      // Not "invalid": a valid token must not look revoked during an outage or a missing migration 056.
      console.error('[requireAgent] token owner lookup failed:', err instanceof Error ? err.message : (err as { message?: string })?.message ?? err)
      return { error: NextResponse.json({ error: 'No pudimos verificar el token. Probá de nuevo en un rato.' }, { status: 503 }) }
    }
  }
  if (!userId) return invalid
  if (!(await rateLimit(`rl:user:${userId}`, USER_LIMIT, USER_WINDOW_SEC))) {
    return { error: tooManyRequests(USER_WINDOW_SEC) }
  }
  const jwt = mintAgentJwt(userId)
  if (!jwt) return notConfigured

  // supabase-js only sets Authorization when the caller did not, so every request carries this JWT.
  const supabase = createClient(process.env.NEXT_PUBLIC_SUPABASE_URL!, process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY!, {
    global: { headers: { Authorization: `Bearer ${jwt}` } },
    auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false },
  })
  return { supabase, user: { id: userId } }
}

/**
 * Verifies the session's JWT signature, then applies the per-user rate limit (401 / 503 / 429).
 * With `agentRead`, a read-only route also accepts `Authorization: Bearer wpt_…` (S3); without it
 * the header is ignored.
 */
export async function requireUser(opts?: { agentRead?: boolean }): Promise<AuthSuccess | AuthFailure> {
  if (opts?.agentRead) {
    const reqHeaders = headers()
    const authorization = reqHeaders.get('authorization')
    if (authorization?.startsWith('Bearer wpt_')) return requireAgent(authorization.slice('Bearer '.length), reqHeaders)
  }
  const supabase = createServerClientInstance()
  // getSession() alone trusts the cookie as-is, so a forged cookie would pass
  // (odd/tasks/security-hardening.md S1). getClaims() verifies an asymmetric JWT (ES256) locally
  // against the project's JWKS (cached 10 min), with no Auth round trip. A JWT signed with the
  // legacy HS256 secret (the header's alg starts with HS, no kid) falls back to getUser(): the Auth
  // server checks it, a network call (auth-js GoTrueClient.getClaims).
  // ponytail: a signed-out or banned user's JWT stays valid until it expires (1 h); switch
  // back to getUser() if immediate revocation ever matters more than ~100-600 ms per call.
  const { data, error } = await supabase.auth.getClaims().catch(badJwtAsUnauthorized)
  const user = data?.claims?.sub ? { id: data.claims.sub } : null
  // An Auth outage is not a bad session: 503 tells the client to retry, not to log in again.
  if (error && (isAuthRetryableFetchError(error) || (error.status ?? 0) >= 500)) {
    console.error('[requireUser] Auth server unavailable:', error.message)
    return { error: NextResponse.json({ error: 'No se pudo verificar tu sesión. Probá de nuevo en unos minutos.' }, { status: 503 }) }
  }
  if (error || !user) {
    return { error: NextResponse.json({ error: SESSION_EXPIRED }, { status: 401 }) }
  }
  if (!(await rateLimit(`rl:user:${user.id}`, USER_LIMIT, USER_WINDOW_SEC))) {
    return { error: tooManyRequests(USER_WINDOW_SEC) }
  }
  return { supabase, user }
}

export function isAuthFailure(result: AuthSuccess | AuthFailure): result is AuthFailure {
  return 'error' in result
}
