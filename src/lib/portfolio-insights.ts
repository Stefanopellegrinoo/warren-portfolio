import type { SupabaseClient } from '@supabase/supabase-js'
import { cached } from '@/lib/cache'
import { closeOnOrBefore, type DailyBar } from '@/lib/daily-bars'
import { fetchYahooProfile } from '@/lib/fundamentals/yahoo'
import { parseTicker } from '@/lib/fundamentals/ticker'
import { sectorName } from '@/lib/fundamentals/summary'
import { fetchDailyBars } from '@/lib/historical-prices'
import { loadPortfolioNow } from '@/lib/ledger-now'
import { argentinaDate } from '@/lib/utils'

// Per-position data (odd/tasks/ai-experience.md S6, T8a; S14): the sector in Spanish and the 1 week, 1 month and
// year-to-date changes, as fractions (0.1 = 10 %), for each held stock, CEDEAR and ON. Resumen's period control reads the
// changes. Nothing here fails the whole answer: a value that cannot be read is null.

/** One held position's extra data (GET /api/portfolio/insights). Changes are fractions; null = unknown. */
export interface PositionInsight {
  ticker: string
  sector: string | null
  change1w: number | null
  change1m: number | null
  changeYtd: number | null
}

export const ON_SECTOR = 'Renta fija (ON)'
const MAX_TICKERS = 60
const CONCURRENCY = 5
const SECTOR_TTL = 7 * 86_400
const CHANGES_TTL = 6 * 3600

type Changes = Pick<PositionInsight, 'change1w' | 'change1m' | 'changeYtd'>
const NO_CHANGES: Changes = { change1w: null, change1m: null, changeYtd: null }

/** Yahoo's symbol for a held ticker: BCBA:GGAL → GGAL.BA, BRK.B → BRK-B, BTCUSDT → BTC-USD; null when it is none. */
function yahooSymbol(ticker: string): string | null {
  const t = parseTicker(ticker)
  if (!t) return null
  return t.startsWith('BCBA:') ? `${t.slice(5)}.BA` : t.replace(/\./g, '-')
}

/** `day` minus a week, as YYYY-MM-DD. */
const weekBefore = (day: string) => new Date(Date.parse(day) - 7 * 86_400_000).toISOString().slice(0, 10)

/** The same day a month earlier, or the previous month's last day when it has no such day (Mar 31 → Feb 28). */
function monthBefore(day: string): string {
  const [y, m, d] = day.split('-').map(Number)
  const lastOfPrevious = new Date(Date.UTC(y, m - 1, 0)).getUTCDate()
  return new Date(Date.UTC(y, m - 2, Math.min(d, lastOfPrevious))).toISOString().slice(0, 10)
}

const change = (last: number, base: number | null) =>
  base !== null && base > 0 && last > 0 ? Math.round((last / base - 1) * 1e6) / 1e6 : null

/**
 * The sector in Spanish, cached 7 days. A CEDEAR's .BA profile often has none: it takes the one of the same symbol abroad.
 * ponytail: a local name with no listing abroad stays null, and one sharing its symbol with another company would read
 * that company's sector; a CEDEAR→underlying map would be exact.
 */
async function sectorOf(ticker: string): Promise<string | null> {
  const symbol = yahooSymbol(ticker)
  if (!symbol) return null
  return cached(`insights:sector:v1:${ticker}`, SECTOR_TTL, async () => {
    let sector = (await fetchYahooProfile(symbol)).sector
    if (!sector && symbol.endsWith('.BA')) sector = (await fetchYahooProfile(symbol.slice(0, -3))).sector
    return sector ? sectorName(sector) : null
  })
}

/**
 * 1w, 1m and ytd from Yahoo's daily closes, cached 6 hours. The closes are already adjusted by every later split (as Yahoo's
 * chart answers), so the ratio of two of them is the real change; the as-traded series (`unadjustSplits`) is only for
 * valuing quantities. Each change is null without a close on or before its base day.
 */
async function changesOf(ticker: string, today: string): Promise<Changes> {
  const symbol = yahooSymbol(ticker)
  if (!symbol) return NO_CHANGES
  // The values depend on the day (1w, 1m and ytd move with it), so the Argentina date is part of the key.
  // An empty or unusable series is not cached: the fetcher throws, and `cached` retries a throwing fetcher once, so the read is memoized.
  let read: Promise<Changes | null> | undefined
  const compute = () => (read ??= (async () => {
    const lastYear = `${Number(today.slice(0, 4)) - 1}-12-31`
    // From the earlier of the last close of the previous year and a month back (early January needs the month).
    const from = new Date(`${[lastYear, monthBefore(today)].sort()[0]}T00:00:00Z`)
    const bars: DailyBar[] = await fetchDailyBars(symbol, from, new Date(`${today}T23:59:59Z`))
    const last = bars.reduce<DailyBar | null>((a, b) => (!a || b.date > a.date ? b : a), null)
    if (!last || !(last.close > 0)) return null
    return {
      change1w: change(last.close, closeOnOrBefore(bars, weekBefore(today))),
      change1m: change(last.close, closeOnOrBefore(bars, monthBefore(today))),
      changeYtd: change(last.close, closeOnOrBefore(bars, lastYear)),
    }
  })())
  try {
    return await cached(`insights:changes:v2:${ticker}:${today}`, CHANGES_TTL, async () => {
      const changes = await compute()
      if (!changes) throw new Error('no usable bars')
      return changes
    })
  } catch (err) {
    if ((await compute().catch(() => undefined)) === null) return NO_CHANGES // unusable series: nulls, not cached
    throw err
  }
}

async function insightOf(ticker: string, today: string): Promise<PositionInsight> {
  const [sector, changes] = await Promise.all([
    sectorOf(ticker).catch(() => null),
    changesOf(ticker, today).catch(() => NO_CHANGES),
  ])
  return { ticker, sector, ...changes }
}

/** The signed-in user's held tickers with their sector and changes: ONs first-class (sector, no changes), at most 60 stocks. */
// ponytail: one cached Yahoo read per ticker, five at a time; a batch source if portfolios outgrow 60 tickers.
export async function loadInsights(supabase: SupabaseClient, userId: string, today: string = argentinaDate()): Promise<PositionInsight[]> {
  const { stockPositions, onPositions } = await loadPortfolioNow(supabase, userId, today)
  const stocks = stockPositions.slice(0, MAX_TICKERS).map(p => p.ticker)
  const out: PositionInsight[] = new Array(stocks.length)
  let next = 0
  await Promise.all(
    Array.from({ length: Math.min(CONCURRENCY, stocks.length) }, async () => {
      while (next < stocks.length) {
        const i = next++
        out[i] = await insightOf(stocks[i], today)
      }
    }),
  )
  return [...out, ...onPositions.map(p => ({ ticker: p.ticker, sector: ON_SECTOR, ...NO_CHANGES }))]
}
