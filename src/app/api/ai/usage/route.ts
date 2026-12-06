// GET /api/ai/usage (odd/tasks/ai-experience.md S8, S9): the caller's token usage and its dollars of the last 30 days (Argentina dates).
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

interface UsageRow {
  provider: string; model: string; kind: string; input_tokens: number; output_tokens: number
  cost_usd: number | string | null; list_cost_usd: number | string | null; cost_estimated: boolean | null; created_at: string
}

interface Counts { calls: number; inputTokens: number; outputTokens: number }
const zero = (): Counts => ({ calls: 0, inputTokens: 0, outputTokens: 0 })

/** A stored dollar amount (numeric comes as a number, or a string from some clients), or null when absent or not a valid amount. */
const dollars = (v: unknown): number | null => {
  const n = typeof v === 'number' ? v : typeof v === 'string' && v.trim() ? Number(v) : NaN
  return Number.isFinite(n) && n >= 0 ? n : null
}
const round6 = (n: number) => Math.round(n * 1e6) / 1e6
/** A running sum that remembers whether any priced row went in: `value` is null when none did. */
const sum = () => ({ total: 0, priced: false, add(v: number | null) { if (v !== null) { this.total += v; this.priced = true } }, get value() { return this.priced ? round6(this.total) : null } })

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
      .select('provider, model, kind, input_tokens, output_tokens, cost_usd, list_cost_usd, cost_estimated, created_at')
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
  const totals = { questions: 0, ...zero(), cost: sum(), list: sum(), estimated: false }
  const byDay = new Map(days.map(date => [date, { ...zero(), list: sum() }]))
  const byModel = new Map<string, Counts & { provider: string; model: string; cost: ReturnType<typeof sum>; list: ReturnType<typeof sum>; estimated: boolean }>()
  const add = (c: Counts, input: number, output: number) => { c.calls++; c.inputTokens += input; c.outputTokens += output }
  for (const r of data) {
    const day = byDay.get(argentinaDate(new Date(r.created_at)))
    if (!day) continue
    const input = Number(r.input_tokens), output = Number(r.output_tokens)
    const cost = dollars(r.cost_usd), list = dollars(r.list_cost_usd), estimated = r.cost_estimated === true
    if (r.kind === 'classifier') totals.questions++
    add(totals, input, output)
    add(day, input, output)
    totals.cost.add(cost); totals.list.add(list); day.list.add(list)
    if (estimated) totals.estimated = true
    const key = `${r.provider}\u0000${r.model}`
    const m = byModel.get(key) ?? { provider: r.provider, model: r.model, ...zero(), cost: sum(), list: sum(), estimated: false }
    add(m, input, output)
    m.cost.add(cost); m.list.add(list)
    if (estimated) m.estimated = true
    byModel.set(key, m)
  }
  return NextResponse.json({
    totals: { questions: totals.questions, calls: totals.calls, inputTokens: totals.inputTokens, outputTokens: totals.outputTokens, costUsd: totals.cost.value ?? 0, listCostUsd: totals.list.value ?? 0, estimated: totals.estimated },
    byDay: days.map(date => {
      const d = byDay.get(date)!
      return { date, calls: d.calls, inputTokens: d.inputTokens, outputTokens: d.outputTokens, listCostUsd: d.list.value ?? 0 }
    }),
    byModel: [...byModel.values()]
      .sort((a, b) => b.inputTokens + b.outputTokens - (a.inputTokens + a.outputTokens))
      .map(m => ({ provider: m.provider, model: m.model, calls: m.calls, inputTokens: m.inputTokens, outputTokens: m.outputTokens, costUsd: m.cost.value, listCostUsd: m.list.value, estimated: m.estimated })),
  })
}
