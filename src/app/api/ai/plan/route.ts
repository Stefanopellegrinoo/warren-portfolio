// GET /api/ai/plan (odd/tasks/ai-experience.md S9): the live usage meters of the caller's plan (OpenCode Go: 5 hours,
// week, month). Session only. The stored key is decrypted for this one outbound call; neither it nor the provider's
// body is ever logged or returned: only the validated meters leave.
import { NextResponse } from 'next/server'
import { isAuthFailure } from '@/lib/api-auth'
import { serverError } from '@/lib/api/errors'
import { rateLimit, tooManyRequests } from '@/lib/rate-limit'
import { loadSettings } from '@/lib/ai/chat'
import { getProvider } from '@/lib/ai/providers'
import { jsonError, signedIn } from '../chats/shared'

export const dynamic = 'force-dynamic'
export const runtime = 'nodejs'

const TAG = 'API /ai/plan'
const LIMIT = 30
const WINDOW_SEC = 60
const TIMEOUT_MS = 10_000
const NOT_SET_UP = 'Configurá tu proveedor y API key.'
const PLAN_ERROR = 'No pudimos leer el uso de tu plan.'
const WINDOWS = ['rolling', 'weekly', 'monthly'] as const

interface Meter { window: (typeof WINDOWS)[number]; percent: number; status: 'ok' | 'rate-limited'; resetsAt: string }

const isObject = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v)

/** The meters of the provider's body, in a fixed order; a window that does not validate is dropped. Null when none is valid. */
function parseMeters(body: unknown): Meter[] | null {
  const usage = isObject(body) ? body.usage : undefined
  if (!isObject(usage)) return null
  const meters: Meter[] = []
  for (const window of WINDOWS) {
    const m = usage[window]
    if (!isObject(m)) continue
    const { status, percent, resetsAt } = m
    if (status !== 'ok' && status !== 'rate-limited') continue
    if (typeof percent !== 'number' || !Number.isFinite(percent)) continue
    const reset = typeof resetsAt === 'string' ? Date.parse(resetsAt) : NaN
    if (Number.isNaN(reset)) continue
    meters.push({ window, percent: Math.min(100, Math.max(0, percent)), status, resetsAt: new Date(reset).toISOString() })
  }
  return meters.length ? meters : null
}

export async function GET() {
  const auth = await signedIn()
  if (isAuthFailure(auth)) return auth.error
  const userId = auth.user.id
  if (!(await rateLimit(`rl:ai-plan:${userId}`, LIMIT, WINDOW_SEC))) return tooManyRequests(WINDOW_SEC)

  let settings
  try {
    settings = await loadSettings(userId)
  } catch (err) {
    return serverError(TAG, err)
  }
  if (!settings) return jsonError(NOT_SET_UP, 409)

  const url = getProvider(settings.provider)?.planUsageUrl
  if (!url) return NextResponse.json({ provider: settings.provider, meters: null })

  const failed = () => NextResponse.json({ provider: settings.provider, meters: null, error: PLAN_ERROR })
  try {
    const res = await fetch(url, {
      headers: { Authorization: `Bearer ${settings.apiKey}`, 'User-Agent': 'warren/1.0' },
      signal: AbortSignal.timeout(TIMEOUT_MS),
      redirect: 'error', // never send the key anywhere else
    })
    if (!res.ok) {
      res.body?.cancel().catch(() => {}) // the provider's body may echo the key: never read it
      console.warn(`[${TAG}] provider answered ${res.status}`) // the status only: a revoked key or an outage stays visible
      return failed()
    }
    const meters = parseMeters(await res.json())
    if (meters) return NextResponse.json({ provider: settings.provider, meters })
    console.warn(`[${TAG}] unexpected plan usage shape`) // fixed text: never the body
    return failed()
  } catch {
    // not the error itself: it could echo the key
    console.error(`[${TAG}] could not read the plan usage`)
    return failed()
  }
}
