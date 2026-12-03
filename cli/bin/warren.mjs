#!/usr/bin/env node
// warren: read-only CLI for the Warren portfolio API, for humans and AI agents.
// Node >= 18 stdlib only. JSON on stdout; errors as {"error","status"} on stderr.
import { parseArgs } from 'node:util'

const DEFAULT_URL = 'https://warren.fratellipastas.com'
const MAX_QUOTE_TICKERS = 50 // the quote route's cap
const MAX_LIMIT = 1000 // TransactionQuerySchema in src/lib/schemas/transaction.ts

const OVERVIEW = `warren - read your Warren portfolio from the terminal (read-only, JSON output)

Usage: warren <command> [options]

Commands:
  summary                                  Portfolio totals and the ARS / MEP / CCL views
  positions                                Open positions (stocks/CEDEARs and ONs)
  quote <TICKER...>                        Live quotes for one or more tickers (max ${MAX_QUOTE_TICKERS})
  transactions [--page N] [--limit N]      Your transactions, newest first
  transactions --closed [--page N] [--limit N]
                                           Realized (closed) stock sales, newest first
  alerts                                   Your price alerts

Run "warren <command> --help" for its options and the currency and units of each amount.

Environment:
  WARREN_TOKEN   Required. A personal token (wpt_...) created in the app's "Agentes de IA" page.
  WARREN_URL     Optional. Default ${DEFAULT_URL}

Output:
  Success: one JSON document on stdout.
  Error:   {"error": "<message>", "status": <HTTP status, 0 if none>} on stderr.

Exit codes:
  0  success
  1  API error (non-2xx) or network failure
  2  usage error (unknown command, bad option or number, missing WARREN_TOKEN)
`

const HELP = {
  summary: `Usage: warren summary

GET /api/positions and prints { summary, currencies, unpricedCount, unpricedTickers, lastRefresh }.

Units:
  summary.*            money in USD (quotes are USD, BCBA prices converted by CCL).
  summary.*_pct        fractions (0.05 = 5%): open_pnl_pct and realized_pnl_pct over invested,
                       day_pnl_pct over yesterday's value.
  summary.cash.balance the broker's dollar balance (dólar MEP).
  currencies           the same portfolio in three currencies: every Amounts object is
                       { ARS: pesos, MEP: dólar MEP, CCL: dólar cable }.
  currencies.fx        mep / ccl in ARS per USD, with their dates.
  currencies.totals.openPnlPct, .dayChangePct and positions[*].pnlPct are fractions per currency;
  currencies.positions[*].dayChangePct is a fraction.
  currencies is absent when today's dollar rates are unavailable.
  unpricedCount / unpricedTickers: positions with no price from any source.
  lastRefresh: ISO time of the last price refresh, or null.
`,
  positions: `Usage: warren positions

GET /api/positions and prints { positions, onPositions }.

Units (each position):
  quantity             shares (ONs: nominal value / 100).
  avg_cost, total_invested, current_price, market_value, pnl, day_change: USD.
  pnl_pct              fraction of total_invested (0.05 = 5%).
  day_change_pct       fraction (0.005 = 0.5%).
  ONs: avg_cost and current_price are USD per 100 nominal.
  price_as_of          ISO time of the quote.
For the same positions in ARS / MEP / CCL use "warren summary" (currencies.positions).
`,
  quote: `Usage: warren quote <TICKER...>

GET /api/quote?tickers=A,B and prints one entry per ticker (1 to 50 tickers).
Argentine shares use the BCBA: prefix, for example BCBA:GGAL.

Units (each entry):
  price, change        USD (BCBA prices converted from ARS by CCL).
  change_pct           percent units (0.8 = 0.8%), NOT a fraction.
  extended             pre/post-market { session, price (USD), change_pct (percent units) } or null.
  last_updated         ISO time.
  unavailable: true    the ticker had no quote (price null).
`,
  transactions: `Usage: warren transactions [--closed] [--page N] [--limit N]

Options:
  --page N    page number, from 1 (default 1)
  --limit N   rows per page, 1 to ${MAX_LIMIT} (default 100)
  --closed    realized stock sales instead of transactions

Without --closed: GET /api/transactions, prints { data, pagination: { page, limit, total, totalPages } }.
  quantity, price, commission: USD (CCL), the ledger's engine values. Stocks and CEDEARs: quantity is
  underlying shares and price is USD per underlying share (a CEDEAR row is per underlying share, not
  per CEDEAR). ONs: quantity is nominal value / 100 and price is USD per 100 nominal.
  commission is a USD total.
  trade_price, trade_commission: in trade_currency (ARS, MEP = dólar MEP, CCL = dólar cable),
  as on the broker ticket; fx_mep / fx_ccl in ARS per USD.

With --closed: GET /api/transactions/closed, prints { data, count }.
  invested, proceeds, pnl: USD (CCL); avg_cost, close_price: USD per share (stocks and CEDEARs only).
  pnl_pct: fraction of invested (0.05 = 5%).
`,
  alerts: `Usage: warren alerts

GET /api/price-alerts and prints { alerts }.
  value: the alert threshold, in the units the chart shows. Price alerts: USD for US and BCBA: tickers
  (BCBA converted from ARS by CCL), USDT for crypto, USD per 100 nominal for ONs.
  Indicator alerts (source other than price): the indicator's own units (RSI 0-100).
`,
}

class UsageError extends Error {}

function fail(error, status, code) {
  process.stderr.write(JSON.stringify({ error, status }) + '\n')
  process.exit(code)
}

function positiveInt(flag, raw, max) {
  const n = Number(raw)
  if (raw !== undefined && !(Number.isInteger(n) && n >= 1 && n <= max)) {
    throw new UsageError(max === Infinity ? `${flag} must be a positive integer` : `${flag} must be an integer from 1 to ${max}`)
  }
  return raw === undefined ? undefined : n
}

/** The API path for the command, or a UsageError. */
function pathFor(command, values, positionals) {
  switch (command) {
    case 'summary':
    case 'positions':
      return '/api/positions'
    case 'quote':
      if (positionals.length === 0) throw new UsageError('quote needs at least one ticker')
      if (positionals.length > MAX_QUOTE_TICKERS) throw new UsageError(`quote takes at most ${MAX_QUOTE_TICKERS} tickers (got ${positionals.length})`)
      return '/api/quote?' + new URLSearchParams({ tickers: positionals.join(',') })
    case 'transactions': {
      const page = positiveInt('--page', values.page, Infinity) ?? 1
      const limit = positiveInt('--limit', values.limit, MAX_LIMIT) ?? 100
      const base = values.closed ? '/api/transactions/closed' : '/api/transactions'
      return `${base}?limit=${limit}&offset=${(page - 1) * limit}`
    }
    case 'alerts':
      return '/api/price-alerts'
  }
}

function select(command, body) {
  if (command === 'summary') {
    const { summary, currencies, unpricedCount, unpricedTickers, lastRefresh } = body
    return { summary, currencies, unpricedCount, unpricedTickers, lastRefresh }
  }
  if (command === 'positions') return { positions: body.positions, onPositions: body.onPositions }
  return body
}

async function main(argv) {
  const [command, ...rest] = argv
  if (command === undefined || command === '--help' || command === '-h' || command === 'help') {
    process.stdout.write(OVERVIEW)
    return
  }
  if (!Object.hasOwn(HELP, command)) throw new UsageError(`Unknown command: ${command}. Run warren --help`)

  const options = { help: { type: 'boolean', short: 'h' } }
  if (command === 'transactions') Object.assign(options, { closed: { type: 'boolean' }, page: { type: 'string' }, limit: { type: 'string' } })
  let parsed
  try {
    parsed = parseArgs({ args: rest, options, allowPositionals: command === 'quote', strict: true })
  } catch (err) {
    throw new UsageError(err.message)
  }
  if (parsed.values.help) {
    process.stdout.write(HELP[command])
    return
  }
  const path = pathFor(command, parsed.values, parsed.positionals)

  const token = process.env.WARREN_TOKEN
  if (!token) throw new UsageError('WARREN_TOKEN is not set')
  const base = (process.env.WARREN_URL || DEFAULT_URL).replace(/\/+$/, '')

  let res
  try {
    res = await fetch(base + path, { headers: { Authorization: `Bearer ${token}`, Accept: 'application/json' } })
  } catch (err) {
    fail(err.cause?.message || err.message, 0, 1)
  }
  const text = await res.text()
  let body
  try {
    body = JSON.parse(text)
  } catch {
    body = undefined
  }
  if (!res.ok) fail(typeof body?.error === 'string' ? body.error : res.statusText, res.status, 1)
  if (body === undefined) fail('The API did not return JSON', res.status, 1)
  process.stdout.write(JSON.stringify(select(command, body), null, 2) + '\n')
}

main(process.argv.slice(2)).catch(err => {
  if (err instanceof UsageError) fail(err.message, 0, 2)
  fail(err.message, 0, 1)
})
