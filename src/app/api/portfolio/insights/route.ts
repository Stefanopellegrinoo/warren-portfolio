// GET /api/portfolio/insights (odd/tasks/ai-experience.md S6, T8a): each held ticker's Spanish sector and its 1 week,
// 1 month and year-to-date changes (fractions), for filtering the holdings. Session only: no agent read token.
import { NextResponse } from 'next/server'
import { isAuthFailure, requireUser } from '@/lib/api-auth'
import { serverError } from '@/lib/api/errors'
import { rateLimit, tooManyRequests } from '@/lib/rate-limit'
import { loadInsights } from '@/lib/portfolio-insights'

export const dynamic = 'force-dynamic'

const LIMIT = 30
const WINDOW_SEC = 60

export async function GET() {
  const auth = await requireUser()
  if (isAuthFailure(auth)) return auth.error
  try {
    // Fails closed: a limiter that throws is the route's normal error (each call reads Yahoo for every held ticker).
    if (!(await rateLimit(`rl:insights:${auth.user.id}`, LIMIT, WINDOW_SEC))) return tooManyRequests(WINDOW_SEC)
    return NextResponse.json({ insights: await loadInsights(auth.supabase, auth.user.id) })
  } catch (err) {
    return serverError('API /portfolio/insights', err)
  }
}
