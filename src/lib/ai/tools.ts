import { z } from 'zod'
import { getMarketDataProvider, MarketDataError } from '@/lib/market-data'
import { cached } from '@/lib/cache'
import { getFullPortfolio } from '@/lib/portfolio-engine'
import { loadPositionsPayload } from '@/lib/positions-payload'
import { loadSplits } from '@/lib/stock-splits'
import { afterSplits } from '@/lib/after-splits'
import { argentinaDate } from '@/lib/utils'
import { ALERT_LINES, ALERT_OPERATORS, ALERT_TIMEFRAMES, parseAlertCreate } from '@/lib/chart/alert-condition'
import type { ToolContext, ToolDef } from './types'

// The read tools of the assistant (odd/tasks/ai-assistant.md S4, S5). Every one reads with the
// signed-in user's own session client (ctx.supabase, under RLS) and never with the service role;
// none writes. propose_price_alert only validates: the user's click creates the alert.

const QUOTE_TTL = 15 // as /api/quote
const MAX_TICKERS = 20
const MAX_ROWS = 100
const DEFAULT_ROWS = 50

const UNKNOWN_TOOL = { error: 'Herramienta desconocida.' }
// Explicit columns, never `*` (odd/tasks/ai-guardrails.md S5): ids and server bookkeeping stay out of the model's reach.
// afterSplits needs ticker, date, quantity, price, asset_type and operation.
const TRANSACTION_COLUMNS = 'date, ticker, operation, quantity, price, commission, total, notes, asset_type, moneda, trade_currency, trade_quantity, trade_price, trade_commission, cedear_ratio, fx_mep, fx_ccl, needs_review, review_note'
const ALERT_COLUMNS = 'ticker, type, operator, value, name, status, source, target, timeframe, periods, created_at, triggered_at'
const READ_FAILED = { error: 'No pude leer ese dato.' }

const ticker = z.string().trim().min(1).max(40)
const limit = z.number().int().min(1).max(MAX_ROWS).default(DEFAULT_ROWS)

const portfolioInput = z.object({})
const quotesInput = z.object({
  tickers: z.array(ticker).min(1).max(MAX_TICKERS).transform(ts => [...new Set(ts.map(t => t.toUpperCase()))]),
})
const transactionsInput = z.object({ ticker: ticker.optional(), limit, offset: z.number().int().min(0).default(0) })
const closedInput = z.object({ ticker: ticker.optional(), limit })
const alertsInput = z.object({ ticker: ticker.optional() })

const tickerProp = { type: 'string', description: 'Ticker as the app shows it, e.g. AAPL, BCBA:GGAL, ONA.' }
const limitProp = { type: 'integer', minimum: 1, maximum: MAX_ROWS, default: DEFAULT_ROWS, description: 'Rows to return.' }

export const AI_TOOLS: ToolDef[] = [
  {
    name: 'get_portfolio',
    description:
      "The user's open portfolio now, valued with live quotes. Returns { positions, onPositions, summary, unpricedCount, unpricedTickers, currencies }. " +
      'Amounts are in USD (CCL) unless noted: quotes are USD (Argentine BCBA: prices are converted from ARS by the CCL dollar). ' +
      'Each position: quantity (shares; for ONs nominal value / 100), avg_cost, total_invested, current_price, market_value, pnl, day_change in USD; ' +
      'for ONs avg_cost and current_price are USD per 100 nominal. pnl_pct and day_change_pct are fractions (0.05 = 5%). ' +
      "summary.*: USD, with open_pnl, realized_pnl, day_pnl and cash.balance (the broker's dollar balance, MEP); summary *_pct fields are fractions. " +
      'currencies (absent when the dollar rates are unavailable) restates the portfolio in three currencies: every amount is { ARS: pesos, MEP: dólar MEP, CCL: dólar cable }, ' +
      'currencies.fx gives mep and ccl in ARS per USD, and percentages there are fractions. ' +
      'unpricedTickers lists positions with no price from any source (valued at cost); unpricedCount and unpricedTickers are absent when there are no positions.',
    inputSchema: { type: 'object', properties: {}, required: [] },
  },
  {
    name: 'get_quotes',
    description:
      'Live quotes for 1 to 20 tickers. Returns one entry per ticker: { ticker, price, change, change_pct, last_updated, extended }. ' +
      'price and change are in USD (BCBA: prices are converted from ARS by the CCL dollar). ' +
      'change_pct is in percent units (0.8 means 0.8%), NOT a fraction, unlike the portfolio tools. ' +
      'extended is the pre- or post-market { session, price (USD), change_pct (percent units) } or null. last_updated is an ISO time. ' +
      'A ticker with no quote comes back with price null and unavailable: true. Argentine shares use the BCBA: prefix, for example BCBA:GGAL.',
    inputSchema: {
      type: 'object',
      properties: { tickers: { type: 'array', items: { type: 'string' }, minItems: 1, maxItems: MAX_TICKERS, description: 'Tickers to quote (uppercased for you).' } },
      required: ['tickers'],
    },
  },
  {
    name: 'get_transactions',
    description:
      "The user's transactions (buys and sells), newest first. Returns { data, total } where total counts all matching rows and data is one page. " +
      'quantity, price and commission are the ledger engine values in USD (CCL): for stocks and CEDEARs quantity is underlying shares and price is USD per underlying share ' +
      '(a CEDEAR row is per underlying share, not per CEDEAR); for ONs quantity is nominal value / 100 and price is USD per 100 nominal; commission is a USD total. ' +
      'trade_price and trade_commission are in trade_currency (ARS, MEP = dólar MEP, CCL = dólar cable) as on the broker ticket; fx_mep and fx_ccl are ARS per USD. ' +
      'A row with stock splits after its date also carries after_splits, saying what it is today.',
    inputSchema: {
      type: 'object',
      properties: {
        ticker: tickerProp,
        limit: limitProp,
        offset: { type: 'integer', minimum: 0, default: 0, description: 'Rows to skip, for the next page.' },
      },
      required: [],
    },
  },
  {
    name: 'get_closed_trades',
    description:
      "The user's realized (closed) stock and CEDEAR sales, newest first. Returns { data, count } where count is the number of matching sales. " +
      'invested, proceeds and pnl are in USD (CCL); avg_cost and close_price are USD per share; quantity is shares; ' +
      'pnl_pct is a fraction of invested (0.05 = 5%); open_date, close_date and days_held describe the holding.',
    inputSchema: { type: 'object', properties: { ticker: tickerProp, limit: limitProp }, required: [] },
  },
  {
    name: 'get_price_alerts',
    description:
      "The user's price alerts, newest first. Returns { alerts }. Each alert has ticker, name, operator, source, target, value, timeframe, periods, status (active, triggered or unavailable). " +
      'value is the threshold in the units the chart shows: USD for US and BCBA: tickers (BCBA converted from ARS by the CCL dollar), USDT for crypto, USD per 100 nominal for ONs; ' +
      "for indicator alerts (source other than price) it is the indicator's own units (RSI is 0-100).",
    inputSchema: { type: 'object', properties: { ticker: tickerProp }, required: [] },
  },
  {
    name: 'propose_price_alert',
    description:
      'Propose a price or indicator alert for the user. This creates nothing: it only validates the proposal, and the alert is created only after the user confirms it in the app. ' +
      'Returns { valid: true, alert } with the alert exactly as it would be saved, or { valid: false, error } with the validation message to tell the user. ' +
      `operator: ${ALERT_OPERATORS.join(', ')} (cross upwards, downwards, or either way). ` +
      `source: what is watched, "price" or an indicator line: ${ALERT_LINES.join(', ')}. ` +
      'target: what it crosses, "value" (a number you give in value), "price" or another indicator line (never the same as source). ' +
      `timeframe (${ALERT_TIMEFRAMES.join(', ')}) and periods (the indicator period fields, e.g. { "rsi": 14 }, { "macdFast": 12, "macdSlow": 26, "macdSignal": 9 }) are required when an indicator line is used and omitted for price against a value. ` +
      'value is in the units of the source: USD for US and BCBA: tickers (BCBA converted from ARS by the CCL dollar), USDT for crypto, USD per 100 nominal for ONs, the indicator\'s own units for indicators (RSI 0-100). ' +
      'name is a short label (1 to 200 characters); color is an optional #rrggbb.',
    inputSchema: {
      type: 'object',
      properties: {
        ticker: tickerProp,
        name: { type: 'string', minLength: 1, maxLength: 200, description: 'Short label for the alert.' },
        operator: { type: 'string', enum: [...ALERT_OPERATORS] },
        source: { type: 'string', enum: ['price', ...ALERT_LINES], default: 'price' },
        target: { type: 'string', enum: ['value', 'price', ...ALERT_LINES], default: 'value' },
        value: { type: 'number', description: 'The number crossed when target is "value".' },
        timeframe: { type: 'string', enum: [...ALERT_TIMEFRAMES], description: 'Required with an indicator line.' },
        periods: { type: 'object', description: 'Indicator periods, required with an indicator line.' },
        color: { type: 'string', description: 'Optional #rrggbb.' },
      },
      required: ['ticker', 'name', 'operator'],
    },
  },
]

/** A short Spanish reason from the first zod issue: which field is wrong. */
function invalid(err: z.ZodError) {
  const path = err.issues[0]?.path.join('.')
  return { error: path ? `Entrada inválida en "${path}".` : 'Entrada inválida.' }
}

async function getQuotes(tickers: string[]) {
  const provider = getMarketDataProvider()
  const settled = await Promise.allSettled(
    tickers.map(async (t) => {
      const q = await cached(`quote:${t}`, QUOTE_TTL, () => provider.getQuote(t))
      return {
        ticker: q.ticker,
        price: q.price,
        change: q.change ?? 0,
        change_pct: q.changePercent,
        last_updated: q.updatedAt,
        extended: q.extended ? { session: q.extended.session, price: q.extended.price, change_pct: q.extended.changePercent } : null,
      }
    })
  )
  return settled.map((r, i) => {
    if (r.status === 'fulfilled') return r.value
    console.error('[ai tools] quote', tickers[i], r.reason instanceof MarketDataError ? `${r.reason.code}: ${r.reason.message}` : r.reason)
    return { ticker: tickers[i], price: null, change: 0, change_pct: null, last_updated: null, extended: null, unavailable: true }
  })
}

async function getTransactions({ supabase, userId }: ToolContext, i: z.infer<typeof transactionsInput>) {
  let query = supabase
    .from('transactions')
    .select(TRANSACTION_COLUMNS, { count: 'exact' })
    .eq('user_id', userId)
    .order('date', { ascending: false })
    .order('created_at', { ascending: false })
    .range(i.offset, i.offset + i.limit - 1)
  if (i.ticker) query = query.eq('ticker', i.ticker.toUpperCase())

  // after_splits is display only: an unreadable splits table serves the rows without it.
  const [{ data, error, count }, splits] = await Promise.all([query, loadSplits().catch(err => {
    console.warn('[ai tools] stock splits unreadable, rows served without after_splits:', err instanceof Error ? err.message : err)
    return new Map()
  })])
  if (error) throw error
  return {
    data: (data ?? []).map(row => {
      const after_splits = afterSplits(row, splits)
      return after_splits ? { ...row, after_splits } : row
    }),
    total: count ?? 0,
  }
}

async function getClosedTrades({ supabase, userId }: ToolContext, i: z.infer<typeof closedInput>) {
  // The realized stock sales from the ledger core (never the stored closed_trades), newest first.
  const { stockClosedTrades } = await getFullPortfolio(supabase, userId, argentinaDate())
  const all = [...stockClosedTrades].reverse().filter(t => !i.ticker || t.ticker === i.ticker.toUpperCase())
  // The model gets no row or user ids (data minimization, S5).
  return { data: all.slice(0, i.limit).map(({ id: _id, user_id: _userId, ...trade }) => trade), count: all.length }
}

async function getPriceAlerts({ supabase, userId }: ToolContext, i: z.infer<typeof alertsInput>) {
  let query = supabase.from('price_alerts').select(ALERT_COLUMNS).eq('user_id', userId)
  if (i.ticker) query = query.eq('ticker', i.ticker)
  const { data, error } = await query.order('created_at', { ascending: false })
  if (error) throw error
  return { alerts: data ?? [] }
}

/** The validation POST /api/price-alerts applies, without its insert: only the user's click creates the alert. */
function proposeAlert(input: unknown) {
  if (typeof input !== 'object' || input === null || Array.isArray(input)) return { error: 'Entrada inválida.' }
  const raw = input as Record<string, unknown>
  // The app only ever writes type 'price' (alert-condition.ts); tickers are upper case.
  const parsed = parseAlertCreate({ ...raw, type: 'price', ticker: typeof raw.ticker === 'string' ? raw.ticker.toUpperCase() : raw.ticker })
  return parsed.ok ? { valid: true, alert: parsed.data } : { valid: false, error: parsed.error }
}

/** Runs one tool; never throws. The result is JSON-serializable. */
export async function executeTool(name: string, input: unknown, ctx: ToolContext): Promise<unknown> {
  try {
    switch (name) {
      case 'get_portfolio': {
        const p = portfolioInput.safeParse(input ?? {})
        if (!p.success) return invalid(p.error)
        return (await loadPositionsPayload(ctx.supabase, ctx.userId, argentinaDate())).body
      }
      case 'get_quotes': {
        const p = quotesInput.safeParse(input)
        return p.success ? await getQuotes(p.data.tickers) : invalid(p.error)
      }
      case 'get_transactions': {
        const p = transactionsInput.safeParse(input ?? {})
        return p.success ? await getTransactions(ctx, p.data) : invalid(p.error)
      }
      case 'get_closed_trades': {
        const p = closedInput.safeParse(input ?? {})
        return p.success ? await getClosedTrades(ctx, p.data) : invalid(p.error)
      }
      case 'get_price_alerts': {
        const p = alertsInput.safeParse(input ?? {})
        return p.success ? await getPriceAlerts(ctx, p.data) : invalid(p.error)
      }
      case 'propose_price_alert':
        return proposeAlert(input)
      default:
        return UNKNOWN_TOOL
    }
  } catch (err) {
    console.error('[ai tools]', name, err)
    return READ_FAILED
  }
}
