// The display blocks of odd/tasks/ai-experience.md S2 (T2a): what the panel shows as cards under an answer, trimmed from
// the result of get_portfolio / get_quotes. The data comes from the tools, not the model; every percent is a fraction.

const MAX_POSITIONS = 50
const MAX_QUOTES = 20

export interface PositionItem {
  ticker: string
  /** The exchange prefix of the ticker ("BCBA" for "BCBA:GGAL"), null when it has none. */
  market: string | null
  assetType: 'ACCION' | 'ON'
  valueUsd: number | null
  /** Fraction of the portfolio total (cash included), as Resumen's "Peso". */
  weight: number | null
  dayChangePct: number | null
  pnlUsd: number | null
  pnlPct: number | null
}

export interface QuoteItem {
  ticker: string
  price: number
  currency: 'USD' | 'USDT'
  changePct: number | null
  updatedAt: string | null
}

export type DataBlock = { kind: 'positions'; items: PositionItem[] } | { kind: 'quotes'; items: QuoteItem[] }

const obj = (v: unknown): Record<string, unknown> => (v && typeof v === 'object' ? (v as Record<string, unknown>) : {})
const num = (v: unknown): number | null => (typeof v === 'number' && Number.isFinite(v) ? v : null)

function positions(result: unknown): DataBlock | null {
  const body = obj(result)
  const rows = (kind: PositionItem['assetType'], list: unknown) =>
    (Array.isArray(list) ? list : []).flatMap(p => {
      const r = obj(p)
      return typeof r.ticker === 'string' && r.ticker ? [{ kind, r, ticker: r.ticker }] : []
    })
  const all = [...rows('ACCION', body.positions), ...rows('ON', body.onPositions)]
  if (!all.length) return null
  const own = all.reduce((s, { r }) => s + (num(r.market_value) ?? 0), 0)
  const summary = num(obj(body.summary).total_market_value)
  const total = summary !== null && summary > 0 ? summary : own
  const items = all
    .map(({ kind, r, ticker }): PositionItem => {
      const value = num(r.market_value)
      return {
        ticker,
        market: ticker.includes(':') ? ticker.slice(0, ticker.indexOf(':')).toUpperCase() : null,
        assetType: kind,
        valueUsd: value,
        weight: value !== null && total > 0 ? value / total : null,
        dayChangePct: num(r.day_change_pct),
        pnlUsd: num(r.pnl),
        pnlPct: num(r.pnl_pct),
      }
    })
    .sort((a, b) => (b.valueUsd ?? -Infinity) - (a.valueUsd ?? -Infinity)) // stable: unpriced ones keep their order, last
    .slice(0, MAX_POSITIONS)
  return { kind: 'positions', items }
}

function quotes(result: unknown): DataBlock | null {
  if (!Array.isArray(result)) return null
  const items = result.flatMap((q): QuoteItem[] => {
    const r = obj(q)
    const price = num(r.price)
    if (typeof r.ticker !== 'string' || !r.ticker || price === null) return [] // no quote: nothing to show
    const pct = num(r.change_pct) // get_quotes gives percent units, the cards take a fraction
    return [{
      ticker: r.ticker,
      price,
      currency: r.ticker.endsWith('USDT') ? 'USDT' : 'USD',
      changePct: pct === null ? null : pct / 100,
      updatedAt: typeof r.last_updated === 'string' ? r.last_updated : null,
    }]
  }).slice(0, MAX_QUOTES)
  return items.length ? { kind: 'quotes', items } : null
}

/** The card block of a tool's result, or null when the tool has none or the result is an error, empty or unreadable. */
export function toDataBlock(name: string, result: unknown): DataBlock | null {
  if (name === 'get_portfolio') return positions(result)
  if (name === 'get_quotes') return quotes(result)
  return null
}
