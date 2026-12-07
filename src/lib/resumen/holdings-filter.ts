import type { FilterPeriod, HoldingsFilter, PositionInsight } from '@/lib/ai/holdings-filter'
import { formatPct } from '@/lib/utils'
import type { HoldingRow } from './holdings'

// odd/tasks/ai-experience.md S6, T8c: applies the filter the model wrote to the dashboard rows.
// Units: every ratio in the filter is a FRACTION (0.1 = 10 %). HoldingRow.dayChangePct and pnlPct are fractions too,
// so they compare as they are; HoldingRow.weightPct is a percentage (12.08 = 12,08 %), so weight bounds are x100.

export const PERIOD_LABEL: Record<FilterPeriod, string> = { day: 'Hoy', '1w': '1 sem', '1m': '1 mes', ytd: 'en el año' }

const FIELD = { '1w': 'change1w', '1m': 'change1m', ytd: 'changeYtd' } as const
const EPS = 1e-9 // 0.08 * 100 and friends are not exact in floating point

/** The row's change over the period (a fraction), or null when unknown. 'day' is the row's own; the rest come from the insights. */
export function periodChange(row: HoldingRow, period: FilterPeriod, insights: PositionInsight[]): number | null {
  if (period === 'day') return row.dayChangePct
  return insights.find(i => i.ticker === row.ticker)?.[FIELD[period]] ?? null
}

/** Inside [min, max] (either may be absent); an unknown value fails when a bound applies. */
function within(v: number | null, min: number | undefined, max: number | undefined): boolean {
  if (min === undefined && max === undefined) return true
  if (v === null) return false
  return (min === undefined || v >= min - EPS) && (max === undefined || v <= max + EPS)
}

/** Null (unknown) rows go last whichever way you sort, like sortRows. */
function sortedBy(rows: HoldingRow[], get: (r: HoldingRow) => number | null, dir: 'asc' | 'desc'): HoldingRow[] {
  return [...rows].sort((a, b) => {
    const av = get(a), bv = get(b)
    if (av === null || bv === null) return av === bv ? 0 : av === null ? 1 : -1
    return dir === 'asc' ? av - bv : bv - av
  })
}

/** Whether the filter reads sector or a non-day change, which only the insights have. */
export function needsInsights(f: HoldingsFilter): boolean {
  if (f.sectors) return true
  if (!f.period || f.period === 'day') return false
  return f.minChangePct !== undefined || f.maxChangePct !== undefined || f.sort?.key === 'change'
}

export function applyHoldingsFilter(rows: HoldingRow[], filter: HoldingsFilter, insights: PositionInsight[]): HoldingRow[] {
  const period = filter.period ?? 'day'
  const sectors = filter.sectors?.map(s => s.trim().toLowerCase())
  const kept = rows.filter(r => {
    if (filter.kinds && !filter.kinds.includes(r.kind)) return false
    if (filter.markets && !filter.markets.includes(r.ticker.startsWith('BCBA:') ? 'BCBA' : 'US')) return false
    if (sectors) {
      const sector = insights.find(i => i.ticker === r.ticker)?.sector
      if (!sector || !sectors.includes(sector.trim().toLowerCase())) return false
    }
    if (!within(periodChange(r, period, insights), filter.minChangePct, filter.maxChangePct)) return false
    if (!within(r.pnlPct, filter.minPnlPct, filter.maxPnlPct)) return false
    // An unpriced row has no weight (0 is a placeholder), so it is unknown here.
    const weight = r.value === null ? null : r.weightPct
    return within(weight, filter.minWeightPct === undefined ? undefined : filter.minWeightPct * 100, filter.maxWeightPct === undefined ? undefined : filter.maxWeightPct * 100)
  })
  const sort = filter.sort
  if (!sort) return kept
  const get = {
    value: (r: HoldingRow) => r.value,
    weight: (r: HoldingRow) => (r.value === null ? null : r.weightPct),
    change: (r: HoldingRow) => periodChange(r, period, insights),
    pnlPct: (r: HoldingRow) => r.pnlPct,
  }[sort.key]
  return sortedBy(kept, get, sort.dir)
}

export interface FilterCriterion {
  id: string
  text: string
  /** The filter without this criterion. */
  remove: (f: HoldingsFilter) => HoldingsFilter
}

const pct = (n: number) => formatPct(n, { digits: Number.isInteger(+(n * 100).toFixed(6)) ? 0 : 1, sign: false })

function range(min: number | undefined, max: number | undefined): string {
  if (min !== undefined && max !== undefined) return `entre ${pct(min)} y ${pct(max)}`
  return min !== undefined ? `más de ${pct(min)}` : `menos de ${pct(max as number)}`
}

const without = <K extends keyof HoldingsFilter>(f: HoldingsFilter, ...keys: K[]): HoldingsFilter => {
  const copy = { ...f }
  for (const k of keys) delete copy[k]
  return copy
}

const KIND = { stock: 'Acciones', cedear: 'CEDEARs', on: 'ONs' }
const MARKET = { BCBA: 'BCBA', US: 'EE.UU.' }
const SORT_KEY = { value: 'valor', weight: 'peso', change: 'variación', pnlPct: 'resultado' }

/** One entry per active part of the filter, in the order the chips show. The label is not a criterion. */
export function describeFilter(f: HoldingsFilter): FilterCriterion[] {
  const out: FilterCriterion[] = []
  if (f.kinds?.length) out.push({ id: 'kinds', text: f.kinds.map(k => KIND[k]).join(', '), remove: x => without(x, 'kinds') })
  if (f.markets?.length) out.push({ id: 'markets', text: f.markets.map(m => MARKET[m]).join(', '), remove: x => without(x, 'markets') })
  if (f.sectors?.length) out.push({ id: 'sectors', text: f.sectors.join(', '), remove: x => without(x, 'sectors') })
  const hasChange = f.minChangePct !== undefined || f.maxChangePct !== undefined
  if (hasChange || (f.period && f.period !== 'day')) {
    const period = PERIOD_LABEL[f.period ?? 'day']
    out.push({ id: 'change', text: hasChange ? `${period}: ${range(f.minChangePct, f.maxChangePct)}` : period, remove: x => without(x, 'period', 'minChangePct', 'maxChangePct') })
  }
  if (f.minPnlPct !== undefined || f.maxPnlPct !== undefined) out.push({ id: 'pnl', text: `Resultado: ${range(f.minPnlPct, f.maxPnlPct)}`, remove: x => without(x, 'minPnlPct', 'maxPnlPct') })
  if (f.minWeightPct !== undefined || f.maxWeightPct !== undefined) out.push({ id: 'weight', text: `Peso: ${range(f.minWeightPct, f.maxWeightPct)}`, remove: x => without(x, 'minWeightPct', 'maxWeightPct') })
  if (f.sort) out.push({ id: 'sort', text: `Orden: ${f.sort.dir === 'desc' ? 'mayor' : 'menor'} ${SORT_KEY[f.sort.key]}`, remove: x => without(x, 'sort') })
  return out
}
