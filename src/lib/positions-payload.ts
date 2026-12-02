import type { SupabaseClient } from '@supabase/supabase-js'
import { fetchQuotesWithFallback } from '@/lib/yahoo-finance'
import { fetchONQuotesWithFallback } from '@/lib/data912-client'
import { valuePortfolio } from '@/lib/portfolio-valuation'
import { loadLastCloses } from '@/lib/ledger-now'
import { currencyViewsFor, loadCurrencyContext, loadPortfolioForViews, type CurrencyContext, type ViewsLedger } from '@/lib/currency-views'
import type { CurrencyViews } from '@/lib/multicurrency'
import type { Position, ONPosition } from '@/types'

type Valued = ReturnType<typeof valuePortfolio>

/** The Pesos / MEP / Cable views; their failure never fails the response. */
async function currencyViews(
  supabase: SupabaseClient,
  userId: string,
  ctx: CurrencyContext | null,
  valued: { positions: Position[]; onPositions: ONPosition[]; cashBalance: number },
  ledger: ViewsLedger
): Promise<{ currencies?: CurrencyViews }> {
  try {
    return ctx ? { currencies: await currencyViewsFor(supabase, userId, ctx, valued, ledger) } : {}
  } catch (err) {
    console.error('[positions] currency views failed:', err)
    return {}
  }
}

export interface PositionsPayload {
  positions: Valued['positions']
  onPositions: Valued['onPositions']
  summary: Valued['summary']
  /** Absent for an empty portfolio (cash only). */
  unpricedCount?: number
  unpricedTickers?: string[]
  /** Absent when today's dollar rates or the views are unavailable. */
  currencies?: CurrencyViews
}

/**
 * The portfolio now, valued: the body of GET /api/positions (before `lastRefresh`) and what the AI
 * tool returns. `cacheable` is the part /api/positions may leave in Redis: set only for a non-empty
 * portfolio with currency views whose dollar is not a last known value.
 */
export async function loadPositionsPayload(
  supabase: SupabaseClient,
  userId: string,
  today: string
): Promise<{ body: PositionsPayload; cacheable: { valued: Valued; currencies: CurrencyViews } | null }> {
  // The portfolio now, from the ledger core (never the stored tables), read once for its currency
  // views too; and today's dollar rates, which do not depend on it.
  const [{ portfolio, ledger }, currencyCtx] = await Promise.all([
    loadPortfolioForViews(supabase, userId, today),
    loadCurrencyContext(supabase).catch(err => {
      console.error('[positions] currency views failed:', err)
      return null
    }),
  ])

  // Handle empty portfolio case
  if (portfolio.stockPositions.length === 0 && portfolio.onPositions.length === 0) {
    // Still return cash balance even if no positions
    const { positions, onPositions, summary } = valuePortfolio(
      { positions: [], onPositions: [], cashBalance: portfolio.cashBalance, realized: 0, onRealized: 0 },
      { stockQuotes: new Map(), onQuotes: new Map() }
    )
    const views = await currencyViews(supabase, userId, currencyCtx, { positions, onPositions, cashBalance: portfolio.cashBalance }, ledger)
    return { body: { positions, onPositions, summary, ...views }, cacheable: null }
  }

  // Fetch quotes for stocks and ONs in parallel
  const stockTickers = portfolio.stockPositions.map((p: Position) => p.ticker)
  const onTickers = portfolio.onPositions.map((p: ONPosition) => p.ticker)

  const [stockQuotes, onQuotes] = await Promise.all([
    stockTickers.length > 0 ? fetchQuotesWithFallback(stockTickers) : Promise.resolve(new Map()),
    onTickers.length > 0 ? fetchONQuotesWithFallback(onTickers) : Promise.resolve(new Map()),
  ])

  // Realized P&L from the ledger core's sales
  const stockRealizedPnl = portfolio.stockClosedTrades.reduce(
    (sum: number, t: { pnl: number }) => sum + (t.pnl ?? 0), 0
  )
  const onRealizedPnl = portfolio.onClosedTrades.reduce(
    (sum: number, t: { pnl: number }) => sum + (t.pnl ?? 0), 0
  )

  // Complete portfolio summary — one valuation rule (S3): live quote, else
  // last close, else the position's own cost. Unpriced positions are counted.
  const valued = valuePortfolio(
    {
      positions: portfolio.stockPositions,
      onPositions: portfolio.onPositions,
      cashBalance: portfolio.cashBalance,
      realized: stockRealizedPnl,
      onRealized: onRealizedPnl,
    },
    { stockQuotes, onQuotes },
    await loadLastCloses(supabase, portfolio.onPositions, onQuotes)
  )
  const { positions, onPositions, summary, unpricedCount, unpricedTickers } = valued
  const views = await currencyViews(supabase, userId, currencyCtx, { positions, onPositions, cashBalance: portfolio.cashBalance }, ledger)

  // Not a state the summary cache may pin: no currency views, or a dollar answered from its last
  // known value (the TTL would keep it while the next miss brings today's). A holding without any
  // quote is no such state: quotes fall back to their last known value for 7 days.
  const cacheable = views.currencies && !currencyCtx?.stale ? { valued, currencies: views.currencies } : null
  return { body: { positions, onPositions, summary, unpricedCount, unpricedTickers, ...views }, cacheable }
}
