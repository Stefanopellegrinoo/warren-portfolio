// odd/tasks/ai-experience.md S6, T8c: the filter the model writes, applied to the dashboard rows.
// Units: the filter's ratios are fractions (0.1 = 10 %); HoldingRow.dayChangePct / pnlPct are fractions too,
// but HoldingRow.weightPct is already a percentage (12.08 = 12,08 %).
import { describe, it, expect } from 'vitest'
import { applyHoldingsFilter, describeFilter, needsInsights, periodChange, PERIOD_LABEL } from '../holdings-filter'
import type { HoldingRow } from '../holdings'
import type { PositionInsight } from '@/lib/ai/holdings-filter'
import { row } from '@/components/resumen/__tests__/fixtures'

const rows: HoldingRow[] = [
  row({ ticker: 'DUK', kind: 'stock', value: 4800, weightPct: 12, pnlPct: 0.27, dayChangePct: -0.005 }),
  row({ ticker: 'BCBA:GGAL', kind: 'stock', value: 3000, weightPct: 8, pnlPct: -0.2, dayChangePct: 0.02 }),
  row({ ticker: 'AAPL', kind: 'cedear', value: 600, weightPct: 1.5, pnlPct: -0.371, dayChangePct: 0.01 }),
  row({ ticker: 'YMCJO', kind: 'on', name: null, value: 1450, weightPct: 3.6, pnlPct: -0.033, dayChangePct: 0.002 }),
  row({ ticker: 'NEW', kind: 'stock', value: null, weightPct: 0, pnlPct: null, dayChangePct: null }),
]
const insights: PositionInsight[] = [
  { ticker: 'DUK', sector: 'Servicios públicos', change1w: 0.01, change1m: -0.12, changeYtd: 0.05 },
  { ticker: 'BCBA:GGAL', sector: 'Finanzas', change1w: -0.03, change1m: 0.04, changeYtd: 0.5 },
  { ticker: 'AAPL', sector: 'Tecnología', change1w: 0.02, change1m: -0.02, changeYtd: null },
  { ticker: 'YMCJO', sector: 'Renta fija (ON)', change1w: null, change1m: null, changeYtd: null },
]
const tickers = (f: Parameters<typeof applyHoldingsFilter>[1], r = rows) => applyHoldingsFilter(r, f, insights).map(x => x.ticker)

describe('applyHoldingsFilter', () => {
  it('returns every row, in order and untouched, for an empty filter', () => {
    expect(applyHoldingsFilter(rows, {}, insights)).toEqual(rows)
    expect(applyHoldingsFilter(rows, { label: 'Todo' }, insights)).toEqual(rows)
  })

  it('filters by kind', () => {
    expect(tickers({ kinds: ['cedear', 'on'] })).toEqual(['AAPL', 'YMCJO'])
  })

  it('reads the market from the ticker prefix: BCBA: is BCBA, anything else is US', () => {
    expect(tickers({ markets: ['BCBA'] })).toEqual(['BCBA:GGAL'])
    expect(tickers({ markets: ['US'] })).toEqual(['DUK', 'AAPL', 'YMCJO', 'NEW'])
    expect(tickers({ markets: ['BCBA', 'US'] })).toHaveLength(5)
  })

  it('filters by sector through the insights; a row without insight does not match', () => {
    expect(tickers({ sectors: ['Tecnología', 'Finanzas'] })).toEqual(['BCBA:GGAL', 'AAPL'])
    expect(tickers({ sectors: ['Tecnología'] }, [...rows])).toEqual(['AAPL']) // NEW has no insight
  })

  it('combines criteria with AND', () => {
    expect(tickers({ kinds: ['stock'], markets: ['US'], sectors: ['Servicios públicos'] })).toEqual(['DUK'])
    expect(tickers({ kinds: ['on'], markets: ['BCBA'] })).toEqual([])
  })

  describe('change bounds (fractions, on the period)', () => {
    it('day uses the row and is the default period', () => {
      expect(tickers({ minChangePct: 0.005 })).toEqual(['BCBA:GGAL', 'AAPL'])
      expect(tickers({ period: 'day', maxChangePct: 0 })).toEqual(['DUK'])
    })
    it('"fell more than 10 % this month" uses change1m', () => {
      expect(tickers({ period: '1m', maxChangePct: -0.1 })).toEqual(['DUK'])
    })
    it('1w and ytd read their own insight field', () => {
      expect(tickers({ period: '1w', minChangePct: 0.01 })).toEqual(['DUK', 'AAPL'])
      expect(tickers({ period: 'ytd', minChangePct: 0.1 })).toEqual(['BCBA:GGAL'])
    })
    it('bounds are inclusive', () => {
      expect(tickers({ period: '1m', minChangePct: 0.04, maxChangePct: 0.04 })).toEqual(['BCBA:GGAL'])
    })
    it('excludes rows with an unknown change when a bound applies, keeps them otherwise', () => {
      expect(tickers({ period: 'ytd', minChangePct: -1 })).toEqual(['DUK', 'BCBA:GGAL'])
      expect(tickers({ minChangePct: -1 })).not.toContain('NEW') // day change null
      expect(tickers({ period: 'ytd' })).toEqual(['DUK', 'BCBA:GGAL', 'AAPL', 'YMCJO', 'NEW'])
    })
  })

  describe('pnl and weight bounds', () => {
    it('pnl: fractions against pnlPct fractions', () => {
      expect(tickers({ minPnlPct: 0.1 })).toEqual(['DUK'])
      expect(tickers({ maxPnlPct: -0.1 })).toEqual(['BCBA:GGAL', 'AAPL'])
      expect(tickers({ minPnlPct: -0.2, maxPnlPct: -0.03 })).toEqual(['BCBA:GGAL', 'YMCJO'])
    })
    it('weight: the filter fraction 0.05 is 5 % and the row field is already a percentage', () => {
      expect(tickers({ minWeightPct: 0.05 })).toEqual(['DUK', 'BCBA:GGAL'])
      expect(tickers({ maxWeightPct: 0.05 })).toEqual(['AAPL', 'YMCJO'])
      expect(tickers({ minWeightPct: 0.08, maxWeightPct: 0.12 })).toEqual(['DUK', 'BCBA:GGAL'])
    })
    it('unpriced rows (no pnl, no weight) are excluded when a bound applies', () => {
      expect(tickers({ minPnlPct: -1 })).not.toContain('NEW')
      expect(tickers({ maxWeightPct: 1 })).not.toContain('NEW')
    })
  })

  describe('sort', () => {
    it('by value, weight and pnlPct, both directions', () => {
      expect(tickers({ sort: { key: 'value', dir: 'asc' } })).toEqual(['AAPL', 'YMCJO', 'BCBA:GGAL', 'DUK', 'NEW'])
      expect(tickers({ sort: { key: 'weight', dir: 'desc' } })).toEqual(['DUK', 'BCBA:GGAL', 'YMCJO', 'AAPL', 'NEW'])
      expect(tickers({ sort: { key: 'pnlPct', dir: 'asc' } })).toEqual(['AAPL', 'BCBA:GGAL', 'YMCJO', 'DUK', 'NEW'])
    })
    it('by change uses the period, rows without it go last', () => {
      expect(tickers({ period: '1m', sort: { key: 'change', dir: 'asc' } })).toEqual(['DUK', 'AAPL', 'BCBA:GGAL', 'YMCJO', 'NEW'])
      expect(tickers({ sort: { key: 'change', dir: 'desc' } })).toEqual(['BCBA:GGAL', 'AAPL', 'YMCJO', 'DUK', 'NEW'])
    })
    it('does not mutate the input rows', () => {
      const before = rows.map(r => r.ticker)
      applyHoldingsFilter(rows, { sort: { key: 'value', dir: 'asc' } }, insights)
      expect(rows.map(r => r.ticker)).toEqual(before)
    })
  })
})

describe('periodChange', () => {
  it('reads day from the row and the other periods from the insight, null when unknown', () => {
    expect(periodChange(rows[0], 'day', insights)).toBe(-0.005)
    expect(periodChange(rows[0], '1m', insights)).toBe(-0.12)
    expect(periodChange(rows[2], 'ytd', insights)).toBeNull()
    expect(periodChange(rows[4], '1w', insights)).toBeNull()
  })
  it('labels the periods as the UI shows them', () => {
    expect(PERIOD_LABEL).toEqual({ day: 'Hoy', '1w': '1 sem', '1m': '1 mes', ytd: 'en el año' })
  })
})

describe('describeFilter', () => {
  it('gives one removable criterion per active part and none for an empty filter', () => {
    expect(describeFilter({ label: 'Algo' })).toEqual([])
    const f = { kinds: ['cedear' as const], sectors: ['Tecnología'], period: '1m' as const, maxChangePct: -0.1, minWeightPct: 0.05, sort: { key: 'value' as const, dir: 'desc' as const } }
    expect(describeFilter(f).map(c => c.text)).toEqual(['CEDEARs', 'Tecnología', '1 mes: menos de −10 %', 'Peso: más de 5 %', 'Orden: mayor valor'])
  })
  it('describes ranges and fractional percentages in es-AR', () => {
    const texts = (f: Parameters<typeof describeFilter>[0]) => describeFilter(f).map(c => c.text)
    expect(texts({ minPnlPct: 0.1, maxPnlPct: 0.255 })).toEqual(['Resultado: entre 10 % y 25,5 %'])
    expect(texts({ markets: ['BCBA', 'US'] })).toEqual(['BCBA, EE.UU.'])
    expect(texts({ period: '1w' })).toEqual(['1 sem'])
    expect(texts({ period: 'day' })).toEqual([])
  })
  it('removing a criterion drops exactly its fields and keeps the rest', () => {
    const f = { kinds: ['stock' as const], period: '1m' as const, minChangePct: 0.1, maxChangePct: 0.3, minPnlPct: 0.2, label: 'X' }
    const [kinds, change, pnl] = describeFilter(f)
    expect(kinds.remove(f)).toEqual({ period: '1m', minChangePct: 0.1, maxChangePct: 0.3, minPnlPct: 0.2, label: 'X' })
    expect(change.remove(f)).toEqual({ kinds: ['stock'], minPnlPct: 0.2, label: 'X' })
    expect(pnl.remove(f)).toEqual({ kinds: ['stock'], period: '1m', minChangePct: 0.1, maxChangePct: 0.3, label: 'X' })
  })
})

describe('needsInsights', () => {
  it('is true for sectors, and for a non-day period used by a change bound or a change sort', () => {
    expect(needsInsights({ sectors: ['Tecnología'] })).toBe(true)
    expect(needsInsights({ period: '1m', maxChangePct: -0.1 })).toBe(true)
    expect(needsInsights({ period: 'ytd', minChangePct: 0 })).toBe(true)
    expect(needsInsights({ period: '1w', sort: { key: 'change', dir: 'asc' } })).toBe(true)
  })

  it('is false when the filter reads only the rows', () => {
    expect(needsInsights({})).toBe(false)
    expect(needsInsights({ kinds: ['cedear'], markets: ['US'], minPnlPct: 0.1, minWeightPct: 0.05, label: 'x' })).toBe(false)
    expect(needsInsights({ period: 'day', maxChangePct: -0.1, sort: { key: 'change', dir: 'asc' } })).toBe(false)
    expect(needsInsights({ maxChangePct: -0.1 })).toBe(false)
    expect(needsInsights({ period: '1m', sort: { key: 'value', dir: 'desc' } })).toBe(false)
    expect(needsInsights({ period: '1m' })).toBe(false)
  })
})
