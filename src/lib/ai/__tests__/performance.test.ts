// @vitest-environment node
// odd/tasks/ai-experience.md S15, T10c: get_performance reads what Warren already computes (the derived series, the
// risk functions of /statistics, the benchmark comparison, the CCL history and the insights); a source that fails is null.
import { describe, it, expect, vi, beforeEach } from 'vitest'
import { computeUniverseRiskMetrics, computeUniverseTwr } from '@/lib/asset-universe'

const h = vi.hoisted(() => ({
  getDerivedSeries: vi.fn(),
  fetchBenchmarkComparison: vi.fn(),
  getHistoricalCCL: vi.fn(),
  loadInsights: vi.fn(),
}))
vi.mock('@/lib/derived-series', () => ({ getDerivedSeries: h.getDerivedSeries }))
vi.mock('@/lib/benchmark', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/lib/benchmark')>()),
  fetchBenchmarkComparison: h.fetchBenchmarkComparison,
}))
vi.mock('@/lib/currency', () => ({ getHistoricalCCL: h.getHistoricalCCL }))
vi.mock('@/lib/portfolio-insights', () => ({ loadInsights: h.loadInsights }))

const { getPerformance } = await import('../performance')

const ctx = { supabase: {} as never, userId: 'u1' }
const row = (snapshot_date: string, total_value: number) => ({ snapshot_date, total_value, total_invested: total_value, pnl: 0, cash_value: 0 })
// Without flows the TWR index is value / 100.
const ROWS = [
  row('2025-12-31', 100), row('2026-09-01', 110), row('2026-11-03', 120), row('2026-11-27', 135), row('2026-12-04', 150),
]
const series = (rows: unknown[] = ROWS, extra = {}) => ({ rows, degraded: false, degradedReasons: [], flags: {}, income: [], externalFlows: [], fundedDeposits: null, ...extra })
const CCL = new Map([['2025-12-31', 1000], ['2026-09-01', 1100], ['2026-11-03', 1200], ['2026-11-27', 1350], ['2026-12-03', 1500]])
const comparison = (id: string, label: string, portfolioPct: number, benchmarkPct: number, priceOnly = false) =>
  ({ id, label, priceOnly, points: [{ date: '2025-12-31', portfolioPct: 0, benchmarkPct: 0 }, { date: '2026-12-04', portfolioPct, benchmarkPct }], excessPp: portfolioPct - benchmarkPct })

beforeEach(() => {
  vi.clearAllMocks()
  vi.spyOn(console, 'warn').mockImplementation(() => {})
  vi.spyOn(console, 'error').mockImplementation(() => {})
  h.getDerivedSeries.mockResolvedValue(series())
  h.getHistoricalCCL.mockResolvedValue(CCL)
  h.fetchBenchmarkComparison.mockImplementation(async (id: string) =>
    id === 'SPY' ? comparison('SPY', 'S&P 500 (SPY)', 50, 12.34) : id === 'QQQ' ? comparison('QQQ', 'Nasdaq 100 (QQQ)', 50, 20) : comparison('MERV_CCL', 'MERVAL (USD CCL)', 50, 8, true))
  h.loadInsights.mockResolvedValue([
    { ticker: 'AAPL', sector: 'Tecnología', change1w: 0.0123, change1m: -0.05, changeYtd: 0.3 },
    { ticker: 'ONA', sector: 'Renta fija (ON)', change1w: null, change1m: null, changeYtd: null },
  ])
})

describe('getPerformance', () => {
  it('summarises the value series: start, now, max and min with their dates, in USD', async () => {
    const out: any = await getPerformance(ctx)
    expect(out.as_of).toBe('2026-12-04')
    expect(out.value).toEqual({
      start: { date: '2025-12-31', usd: 100 }, now: { date: '2026-12-04', usd: 150 },
      max: { date: '2026-12-04', usd: 150 }, min: { date: '2025-12-31', usd: 100 },
    })
  })

  it('gives the 1w, 1m, 3m, ytd and 1y changes as flow-adjusted TWR in percent units, null when the history does not reach back', async () => {
    const out: any = await getPerformance(ctx)
    expect(Object.keys(out.returns)).toEqual(['1w', '1m', '3m', 'ytd', '1y', 'since_start'])
    expect(out.returns['1w']).toMatchObject({ from: '2026-11-27', twr_pct: 11.11 })
    expect(out.returns['1m']).toMatchObject({ from: '2026-11-04', twr_pct: 25 })
    expect(out.returns['3m']).toMatchObject({ from: '2026-09-04', twr_pct: 36.36 })
    expect(out.returns.ytd).toMatchObject({ from: '2025-12-31', twr_pct: 50 })
    expect(out.returns['1y']).toBeNull() // the series starts 2025-12-31, after 2025-12-04
    expect(out.returns.since_start).toMatchObject({ from: '2025-12-31', twr_pct: 50 })
  })

  it('leaves deposits out of twr_pct: with external flows it is the flow-adjusted return of computeUniverseTwr, not the change in value', async () => {
    // 100 → 120 organically, then a 50 deposit lands on 2026-11-27 (185 = 135 + 50), then 185 → 200.
    const rows = [row('2025-12-31', 100), row('2026-11-03', 120), row('2026-11-27', 185), row('2026-12-04', 200)]
    const externalFlows = [{ date: '2026-11-27', amount: 50 }]
    h.getDerivedSeries.mockResolvedValue(series(rows, { externalFlows }))
    const { series: twr } = computeUniverseTwr(rows, 'total', { externalFlows, transactions: [], income: [] })
    const expected = Math.round((twr.at(-1)!.twrIndex / twr[0].twrIndex - 1) * 1e4) / 100

    const out: any = await getPerformance(ctx)
    expect(out.returns.since_start.twr_pct).toBe(expected)
    expect(out.returns.since_start.twr_pct).toBeLessThan(100) // the value doubled; the deposit is not return
    expect(out.value.now.usd).toBe(200)
  })

  it('compares each window with the CCL dollar over the same dates, and restates the return in pesos', async () => {
    const out: any = await getPerformance(ctx)
    // the 4th has no closed-day rate yet: the 3rd's carries forward
    expect(out.returns.ytd).toMatchObject({ ccl_pct: 50, twr_ars_pct: 125 })
    expect(out.returns['1w']).toMatchObject({ ccl_pct: 11.11, twr_ars_pct: 23.46 })
    expect(h.getHistoricalCCL).toHaveBeenCalledTimes(1)
  })

  it('takes the risk metrics from computeUniverseRiskMetrics (the function /statistics uses), as percent units', async () => {
    const rows = Array.from({ length: 200 }, (_, i) => row(new Date(Date.UTC(2026, 0, 1) + i * 86_400_000).toISOString().slice(0, 10), 100 + Math.sin(i / 7) * 10 + i / 10))
    h.getDerivedSeries.mockResolvedValue(series(rows))
    const risk = computeUniverseRiskMetrics(rows, 'total', { externalFlows: [], transactions: [], income: [] })
    expect(risk.sharpeRatio).not.toBeNull()

    const out: any = await getPerformance(ctx)
    expect(out.risk).toEqual({
      max_drawdown_pct: Math.round(risk.maxDrawdown! * 1e4) / 100,
      annualized_vol_pct: Math.round(risk.annualizedVol! * 1e4) / 100,
      sharpe: Math.round(risk.sharpeRatio! * 100) / 100,
      measured_days: risk.pointsUsed,
      measured_from: risk.measuredFrom,
      unavailable_reason: null,
    })
  })

  it('leaves the risk figures null with too few days, never a number', async () => {
    const out: any = await getPerformance(ctx)
    expect(out.risk).toMatchObject({ max_drawdown_pct: 0, annualized_vol_pct: null, sharpe: null, measured_days: 5 })
  })

  it('passes the portfolio TWR series to the benchmark comparison and reports each since the series start', async () => {
    const out: any = await getPerformance(ctx)
    expect(h.fetchBenchmarkComparison.mock.calls.map(c => c[0]).sort()).toEqual(['MERV_CCL', 'QQQ', 'SPY'])
    expect(h.fetchBenchmarkComparison.mock.calls[0][1][0]).toMatchObject({ date: '2025-12-31', twrIndex: 1 })
    expect(out.benchmarks.SPY).toEqual({ label: 'S&P 500 (SPY)', from: '2025-12-31', portfolio_pct: 50, benchmark_pct: 12.34, excess_pp: 37.66, price_only: false })
    expect(out.benchmarks.MERV_CCL).toMatchObject({ price_only: true, benchmark_pct: 8 })
  })

  it('has one benchmark null when its comparison fails, and keeps the rest', async () => {
    h.fetchBenchmarkComparison.mockImplementation(async (id: string) => {
      if (id === 'QQQ') throw new Error('Yahoo down')
      return id === 'SPY' ? comparison('SPY', 'S&P 500 (SPY)', 50, 10) : null
    })
    const out: any = await getPerformance(ctx)
    expect(out.benchmarks.QQQ).toBeNull()
    expect(out.benchmarks.MERV_CCL).toBeNull() // no overlap with the series
    expect(out.benchmarks.SPY.benchmark_pct).toBe(10)
    expect(out.returns.ytd.twr_pct).toBe(50)
  })

  it('has the CCL figures null when the history cannot be read', async () => {
    h.getHistoricalCCL.mockRejectedValue(new Error('fx_rates read'))
    const out: any = await getPerformance(ctx)
    expect(out.returns.ytd).toEqual({ from: '2025-12-31', twr_pct: 50, ccl_pct: null, twr_ars_pct: null })
  })

  it('lists each held asset\'s 1w, 1m and ytd change in percent units from loadInsights, ONs with nulls', async () => {
    const out: any = await getPerformance(ctx)
    expect(h.loadInsights).toHaveBeenCalledWith(ctx.supabase, 'u1')
    expect(out.positions).toEqual([
      { ticker: 'AAPL', change_1w_pct: 1.23, change_1m_pct: -5, change_ytd_pct: 30 },
      { ticker: 'ONA', change_1w_pct: null, change_1m_pct: null, change_ytd_pct: null },
    ])
  })

  it('has positions null when the insights fail', async () => {
    h.loadInsights.mockRejectedValue(new Error('yahoo'))
    expect((await getPerformance(ctx) as any).positions).toBeNull()
  })

  it('reports an account with no history as nulls', async () => {
    h.getDerivedSeries.mockResolvedValue(series([]))
    const out: any = await getPerformance(ctx)
    expect(out.as_of).toBeNull()
    expect(out.value).toBeNull()
    expect(Object.values(out.returns).every(v => v === null)).toBe(true)
    expect(out.benchmarks).toEqual({ SPY: null, QQQ: null, MERV_CCL: null })
    expect(h.fetchBenchmarkComparison).not.toHaveBeenCalled()
  })

  it('flags a degraded series and says what the figures rest on when today\'s cash is negative', async () => {
    h.getDerivedSeries.mockResolvedValue(series([{ ...row('2026-12-04', 100), cash_value: -50 }], { degraded: true }))
    const out: any = await getPerformance(ctx)
    expect(out.degraded).toBe(true)
    expect(out.risk.unavailable_reason).toBe('negative_cash')
    expect(out.value).toBeNull()
  })

  it('fails as a whole when the derived series cannot be read (executeTool answers it as a read failure)', async () => {
    h.getDerivedSeries.mockRejectedValue(new Error('db'))
    await expect(getPerformance(ctx)).rejects.toThrow('db')
  })
})
