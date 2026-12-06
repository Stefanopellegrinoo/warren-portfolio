// GET /api/ai/usage (odd/tasks/ai-experience.md S8): the caller's token usage of the last 30 days (Argentina dates).
// Read with the session client: RLS is the barrier, the user_id filter says it out loud.
import { NextResponse } from 'next/server'
import { isAuthFailure } from '@/lib/api-auth'
import { serverError } from '@/lib/api/errors'
import { argentinaDate } from '@/lib/utils'
import { signedIn } from '../chats/shared'

export const dynamic = 'force-dynamic'
export const runtime = 'nodejs'

const DAYS = 30
const DAY_MS = 24 * 60 * 60 * 1000
const PAGE = 1000
const MAX_PAGES = 50

interface UsageRow { provider: string; model: string; kind: string; input_tokens: number; output_tokens: number; created_at: string }

interface Counts { calls: number; inputTokens: number; outputTokens: number }
const zero = (): Counts => ({ calls: 0, inputTokens: 0, outputTokens: 0 })

export async function GET() {
  const auth = await signedIn()
  if (isAuthFailure(auth)) return auth.error

  // Today and the 29 days before it, oldest first. Argentina has no DST (UTC-3 all year), so 24 h steps are whole days.
  const now = Date.now()
  const days = Array.from({ length: DAYS }, (_, i) => argentinaDate(new Date(now - (DAYS - 1 - i) * DAY_MS)))
  // Pages of PAGE rows, oldest first (a stable order for .range), until a short page: PostgREST caps a response (1000 by default).
  // ponytail: 50 pages = 50,000 rows per 30 days is the ceiling; beyond it the totals undercount. Upgrade: a SQL aggregate view.
  const data: UsageRow[] = []
  for (let page = 0; page < MAX_PAGES; page++) {
    const { data: rows, error } = await auth.supabase
      .from('ai_usage')
      .select('provider, model, kind, input_tokens, output_tokens, created_at')
      .eq('user_id', auth.user.id)
      .gte('created_at', `${days[0]}T00:00:00-03:00`)
      .order('created_at', { ascending: true })
      .order('id', { ascending: true }) // rows of one insert share created_at: id makes the page order total
      .range(page * PAGE, (page + 1) * PAGE - 1)
    if (error) return serverError('API /ai/usage', error)
    data.push(...(rows ?? []))
    if ((rows?.length ?? 0) < PAGE) break
  }

  // ponytail: JS aggregation; a SQL view when a user has many thousands of rows
  const totals = { questions: 0, ...zero() }
  const byDay = new Map(days.map(date => [date, zero()]))
  const byModel = new Map<string, Counts & { provider: string; model: string }>()
  const add = (c: Counts, input: number, output: number) => { c.calls++; c.inputTokens += input; c.outputTokens += output }
  for (const r of data) {
    const day = byDay.get(argentinaDate(new Date(r.created_at)))
    if (!day) continue
    const input = Number(r.input_tokens), output = Number(r.output_tokens)
    if (r.kind === 'classifier') totals.questions++
    add(totals, input, output)
    add(day, input, output)
    const key = `${r.provider}\u0000${r.model}`
    const m = byModel.get(key) ?? { provider: r.provider, model: r.model, ...zero() }
    add(m, input, output)
    byModel.set(key, m)
  }
  return NextResponse.json({
    totals,
    byDay: days.map(date => ({ date, ...byDay.get(date)! })),
    byModel: [...byModel.values()].sort((a, b) => b.inputTokens + b.outputTokens - (a.inputTokens + a.outputTokens)),
  })
}
