// The display block of odd/tasks/ai-experience.md S2 (T2a) and S7 (T2f): the external data an answer read (market quotes),
// trimmed from the result of get_quotes, with its source. The user's own data (get_portfolio...) is never a block.
// The data comes from the tool, not the model; every percent is a fraction.

const MAX_QUOTES = 20

export interface QuoteItem {
  ticker: string
  price: number
  currency: 'USD' | 'USDT'
  changePct: number | null
  updatedAt: string | null
}

// ponytail: single market-data provider; read it from the provider when there are several
const QUOTES_SOURCE = 'Yahoo Finance'

export interface DataBlock { kind: 'quotes'; source: string; items: QuoteItem[] }

const obj = (v: unknown): Record<string, unknown> => (v && typeof v === 'object' ? (v as Record<string, unknown>) : {})
const num = (v: unknown): number | null => (typeof v === 'number' && Number.isFinite(v) ? v : null)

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
  return items.length ? { kind: 'quotes', source: QUOTES_SOURCE, items } : null
}

/** The card block of a tool's result, or null when the tool has none or the result is an error, empty or unreadable. */
export function toDataBlock(name: string, result: unknown): DataBlock | null {
  if (name === 'get_quotes') return quotes(result)
  return null
}
