import { closeOnOrBefore, type DailyBar } from '@/lib/daily-bars'
import { computeUniverseRiskMetrics, computeUniverseTwr, measuredBase, projectHistory } from '@/lib/asset-universe'
import { BENCHMARKS, fetchBenchmarkComparison, type BenchmarkId } from '@/lib/benchmark'
import { getHistoricalCCL } from '@/lib/currency'
import { getDerivedSeries } from '@/lib/derived-series'
import { loadInsights } from '@/lib/portfolio-insights'
import type { ToolContext } from './types'

// get_performance (odd/tasks/ai-experience.md S15, T10c): the whole portfolio's evolution as /statistics and the
// holdings read it, in percent units. Nothing is computed twice: the series is getDerivedSeries, the TWR and the risk
// figures are computeUniverseTwr and computeUniverseRiskMetrics with the inputs the route gives the `total` universe
// (its declared flows and income are empty: only the other universes read them), the benchmarks are
// fetchBenchmarkComparison and the per-asset changes are loadInsights. A source that fails is null; only the derived
// series, which everything stands on, fails the whole answer (the caller answers READ_FAILED).

const DAY_MS = 86_400_000
/** Stands in for the dates of an account with no history, whose windows are all null. */
const NO_DAY = '1970-01-01'
const BENCHMARK_IDS = Object.keys(BENCHMARKS) as BenchmarkId[]

const r2 = (x: number | null) => (x === null ? null : Math.round(x * 100) / 100 + 0) // + 0: no negative zero
/** A fraction as percent units, two decimals. */
const pct = (x: number | null) => (x === null ? null : Math.round(x * 1e4) / 100 + 0)
const ok = <T>(p: PromiseSettledResult<T>) => (p.status === 'fulfilled' ? p.value : null)

const shiftDays = (day: string, days: number) => new Date(Date.parse(day) - days * DAY_MS).toISOString().slice(0, 10)
/** `n` calendar months before `day`, or that month's last day when it has no such day (Mar 31 → Feb 28). */
function monthsBefore(day: string, n: number): string {
  const [y, m, d] = day.split('-').map(Number)
  const lastOfMonth = new Date(Date.UTC(y, m - n, 0)).getUTCDate()
  return new Date(Date.UTC(y, m - 1 - n, Math.min(d, lastOfMonth))).toISOString().slice(0, 10)
}

/** The windows, by the day each opens, counted back from the last day of the series. */
const windows = (end: string, first: string): [string, string][] => [
  ['1w', shiftDays(end, 7)],
  ['1m', monthsBefore(end, 1)],
  ['3m', monthsBefore(end, 3)],
  ['ytd', `${Number(end.slice(0, 4)) - 1}-12-31`],
  ['1y', monthsBefore(end, 12)],
  ['since_start', first],
]

export async function getPerformance({ supabase, userId }: ToolContext) {
  // Held assets' changes need no series: asked together, and never a reason to fail.
  const insights = loadInsights(supabase, userId).catch(() => null)
  const derived = await getDerivedSeries(supabase, userId)
  const rows = derived.rows
  const inputs = { externalFlows: derived.externalFlows, transactions: [], income: [] }

  const base = measuredBase(rows, 'total')
  const points = projectHistory(base.rows, 'total')
  const risk = computeUniverseRiskMetrics(rows, 'total', inputs)
  const { series } = computeUniverseTwr(rows, 'total', inputs)

  const at = (pick: (a: number, b: number) => boolean) =>
    points.reduce((best, p) => (pick(p.value, best.value) ? p : best), points[0])
  const point = (p: { snapshot_date: string; value: number }) => ({ date: p.snapshot_date, usd: r2(p.value) })

  const first = series[0]?.date
  const end = series.at(-1)?.date
  const twr: DailyBar[] = series.map(p => ({ date: p.date, close: p.twrIndex }))

  // Each source on its own: a failure is that source's null.
  const [benchmarks, ccl] = first
    ? await Promise.all([
        Promise.allSettled(BENCHMARK_IDS.map(id => fetchBenchmarkComparison(id, series))),
        getHistoricalCCL(new Date(Date.parse(first) - 10 * DAY_MS), new Date(`${end}T00:00:00Z`))
          .then(m => [...m].map(([date, close]): DailyBar => ({ date, close: Number(close) })))
          .catch((): DailyBar[] | null => null),
      ])
    : [null, null]

  const change = (bars: DailyBar[], from: string) => {
    const [a, b] = [closeOnOrBefore(bars, from), closeOnOrBefore(bars, end!)]
    return a === null || b === null || !(a > 0) ? null : (b / a - 1) * 100
  }
  const returns = Object.fromEntries(
    windows(end ?? NO_DAY, first ?? NO_DAY).map(([key, from]) => {
      const twrPct = end ? change(twr, from) : null
      if (twrPct === null) return [key, null]
      const cclPct = ccl && change(ccl, from)
      return [key, {
        from,
        twr_pct: r2(twrPct),
        ccl_pct: r2(cclPct ?? null),
        twr_ars_pct: cclPct == null ? null : r2(((1 + twrPct / 100) * (1 + cclPct / 100) - 1) * 100),
      }]
    }),
  )

  const held = await insights
  return {
    as_of: rows.at(-1)?.snapshot_date ?? null,
    degraded: derived.degraded,
    value: points.length ? { start: point(points[0]), now: point(points[points.length - 1]), max: point(at((a, b) => a > b)), min: point(at((a, b) => a < b)) } : null,
    returns,
    risk: {
      max_drawdown_pct: pct(risk.maxDrawdown),
      annualized_vol_pct: pct(risk.annualizedVol),
      sharpe: r2(risk.sharpeRatio),
      measured_days: risk.pointsUsed,
      measured_from: risk.measuredFrom,
      unavailable_reason: risk.unavailableReason,
    },
    benchmarks: Object.fromEntries(
      BENCHMARK_IDS.map((id, i) => {
        const cmp = benchmarks && ok(benchmarks[i])
        const last = cmp?.points.at(-1)
        return [id, cmp && last ? {
          label: BENCHMARKS[id].label,
          from: cmp.points[0].date,
          portfolio_pct: r2(last.portfolioPct),
          benchmark_pct: r2(last.benchmarkPct),
          excess_pp: r2(cmp.excessPp),
          price_only: cmp.priceOnly,
        } : null]
      }),
    ),
    positions: held && held.map(i => ({ ticker: i.ticker, change_1w_pct: pct(i.change1w), change_1m_pct: pct(i.change1m), change_ytd_pct: pct(i.changeYtd) })),
  }
}
