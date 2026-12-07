// @vitest-environment node
// odd/tasks/ai-experience.md S6, T8a: loadInsights gives each held stock, CEDEAR and ON its Spanish sector and its 1 week,
// 1 month and year-to-date changes as fractions. Sector: Yahoo's profile, cached 7 days per ticker; changes: daily
// closes, cached 6 hours per ticker. One ticker failing never fails the rest.
import { describe, it, expect, vi, beforeEach } from 'vitest'

const mockPortfolio = vi.fn()
vi.mock('@/lib/ledger-now', () => ({ loadPortfolioNow: (...a: unknown[]) => mockPortfolio(...a) }))
const mockProfile = vi.fn()
vi.mock('@/lib/fundamentals/yahoo', () => ({ fetchYahooProfile: (...a: unknown[]) => mockProfile(...a) }))
const mockBars = vi.fn()
vi.mock('@/lib/historical-prices', () => ({ fetchDailyBars: (...a: unknown[]) => mockBars(...a) }))
// A map-backed `cached`: same contract (key, ttl, fetcher), and it records what was cached and for how long.
const store = new Map<string, string>()
const ttls = new Map<string, number>()
vi.mock('@/lib/cache', () => ({
  cached: async (key: string, ttl: number, fetcher: () => Promise<unknown>) => {
    const hit = store.get(key)
    if (hit !== undefined) return JSON.parse(hit)
    const value = await fetcher()
    store.set(key, JSON.stringify(value))
    ttls.set(key, ttl)
    return value
  },
}))

const { loadInsights } = await import('../portfolio-insights')

const TODAY = '2026-12-06' // a Sunday: the last close is Friday the 4th
const SB = {} as never
const held = (...tickers: string[]) => tickers.map(ticker => ({ ticker }))
const portfolio = (stocks: string[], ons: string[] = []) => ({ stockPositions: held(...stocks), onPositions: held(...ons), stockClosedTrades: [], onClosedTrades: [], cashBalance: 0 })
// Yahoo's closes arrive already divided by every later split, so the ratio of two of them is the real change.
const BARS = [
  { date: '2025-12-30', close: 90 },
  { date: '2025-12-31', close: 100 }, // last close of the previous year
  { date: '2026-11-06', close: 120 }, // one month before
  { date: '2026-11-29', close: 110 }, // a week before (a Sunday: it carries the Friday close)
  { date: '2026-12-04', close: 132 }, // last close
]
const profile = (sector: string | null) => ({ sector })

beforeEach(() => {
  store.clear()
  ttls.clear()
  mockPortfolio.mockReset().mockResolvedValue(portfolio(['AAPL']))
  mockProfile.mockReset().mockResolvedValue(profile('Technology'))
  mockBars.mockReset().mockResolvedValue(BARS)
  vi.spyOn(console, 'warn').mockImplementation(() => {})
  vi.spyOn(console, 'error').mockImplementation(() => {})
})

describe('loadInsights', () => {
  it('returns the Spanish sector and the 1w, 1m and ytd changes as fractions', async () => {
    const out = await loadInsights(SB, 'u1', TODAY)
    expect(out).toHaveLength(1)
    expect(out[0].ticker).toBe('AAPL')
    expect(out[0].sector).toBe('Tecnología')
    expect(out[0].change1w).toBeCloseTo(132 / 110 - 1, 6) // 0.2
    expect(out[0].change1m).toBeCloseTo(0.1, 6)
    expect(out[0].changeYtd).toBeCloseTo(0.32, 6)
    expect(mockPortfolio).toHaveBeenCalledWith(SB, 'u1', TODAY)
  })

  it('a sector Yahoo names outside the eleven keeps its own name; no sector is null', async () => {
    mockPortfolio.mockResolvedValue(portfolio(['AAPL', 'SPY']))
    mockProfile.mockImplementation(async (s: string) => profile(s === 'AAPL' ? 'Something New' : null))
    const out = await loadInsights(SB, 'u1', TODAY)
    expect(out.map(i => i.sector)).toEqual(['Something New', null])
  })

  it('caches the sector 7 days and the changes 6 hours, one key per ticker', async () => {
    await loadInsights(SB, 'u1', TODAY)
    expect(Object.fromEntries(ttls)).toEqual({
      'insights:sector:v1:AAPL': 7 * 86_400,
      [`insights:changes:v2:AAPL:${TODAY}`]: 6 * 3600,
    })
    await loadInsights(SB, 'u1', TODAY) // second call: both come from the cache
    expect(mockProfile).toHaveBeenCalledTimes(1)
    expect(mockBars).toHaveBeenCalledTimes(1)
  })

  it('asks Yahoo with its own symbols: BCBA:GGAL is GGAL.BA, BRK.B is BRK-B', async () => {
    mockPortfolio.mockResolvedValue(portfolio(['BCBA:GGAL', 'BRK.B']))
    await loadInsights(SB, 'u1', TODAY)
    expect(mockProfile.mock.calls.map(c => c[0]).sort()).toEqual(['BRK-B', 'GGAL.BA'])
    expect(mockBars.mock.calls.map(c => c[0]).sort()).toEqual(['BRK-B', 'GGAL.BA'])
  })

  it('reads a window that reaches the last close of the previous year and one month back', async () => {
    await loadInsights(SB, 'u1', TODAY)
    const [, from, to] = mockBars.mock.calls[0] as [string, Date, Date]
    expect(from.toISOString().slice(0, 10) <= '2025-12-31').toBe(true)
    expect(to.toISOString().slice(0, 10)).toBe(TODAY)
  })

  it('in early January one month back is still inside the window', async () => {
    await loadInsights(SB, 'u1', '2027-01-04')
    const [, from] = mockBars.mock.calls[0] as [string, Date, Date]
    expect(from.toISOString().slice(0, 10) <= '2026-12-04').toBe(true)
  })

  it('a CEDEAR whose .BA profile has no sector takes it from the same symbol abroad', async () => {
    mockPortfolio.mockResolvedValue(portfolio(['BCBA:AAPL']))
    mockProfile.mockImplementation(async (s: string) => profile(s === 'AAPL' ? 'Technology' : null))
    expect((await loadInsights(SB, 'u1', TODAY))[0].sector).toBe('Tecnología')
    expect(mockProfile.mock.calls.map(c => c[0])).toEqual(['AAPL.BA', 'AAPL'])
  })

  it('a change whose base close does not exist (the series starts later) is null, never -100%', async () => {
    mockBars.mockResolvedValue([{ date: '2026-12-01', close: 50 }, { date: '2026-12-04', close: 55 }])
    const [i] = await loadInsights(SB, 'u1', TODAY)
    expect([i.change1w, i.change1m, i.changeYtd]).toEqual([null, null, null])
  })

  it('no bars at all gives null changes and keeps the sector', async () => {
    mockBars.mockResolvedValue([])
    const [i] = await loadInsights(SB, 'u1', TODAY)
    expect(i).toEqual({ ticker: 'AAPL', sector: 'Tecnología', change1w: null, change1m: null, changeYtd: null })
  })

  it('an empty or unusable series is not cached: the next call reads Yahoo again', async () => {
    mockBars.mockResolvedValue([])
    await loadInsights(SB, 'u1', TODAY)
    expect([...store.keys()].some(k => k.startsWith('insights:changes:'))).toBe(false)
    expect(mockBars).toHaveBeenCalledTimes(1) // one Yahoo read per call, not a retry
    mockBars.mockResolvedValue([{ date: '2026-12-04', close: 0 }])
    const [zero] = await loadInsights(SB, 'u1', TODAY)
    expect([zero.change1w, zero.change1m, zero.changeYtd]).toEqual([null, null, null])
    expect([...store.keys()].some(k => k.startsWith('insights:changes:'))).toBe(false)
    mockBars.mockResolvedValue(BARS)
    expect((await loadInsights(SB, 'u1', TODAY))[0].changeYtd).toBeCloseTo(0.32, 6) // recovers at once
  })

  it('the changes of one Argentina date are never served on another (rollover, New Year)', async () => {
    await loadInsights(SB, 'u1', TODAY)
    mockBars.mockResolvedValue([
      { date: '2026-12-31', close: 200 }, // the new year's base
      { date: '2027-01-04', close: 220 },
    ])
    const [next] = await loadInsights(SB, 'u1', '2027-01-04')
    expect(mockBars).toHaveBeenCalledTimes(2)
    expect(next.changeYtd).toBeCloseTo(0.1, 6)
    expect(next.changeYtd).not.toBeCloseTo(0.32, 6)
    expect(store.has(`insights:changes:v2:AAPL:${TODAY}`)).toBe(true)
    expect(store.has('insights:changes:v2:AAPL:2027-01-04')).toBe(true)
  })

  it('ONs are "Renta fija (ON)" with null changes and no Yahoo call', async () => {
    mockPortfolio.mockResolvedValue(portfolio([], ['ARC1D']))
    expect(await loadInsights(SB, 'u1', TODAY)).toEqual([{ ticker: 'ARC1D', sector: 'Renta fija (ON)', change1w: null, change1m: null, changeYtd: null }])
    expect(mockProfile).not.toHaveBeenCalled()
    expect(mockBars).not.toHaveBeenCalled()
  })

  it('one ticker failing gives nulls for it and never fails the rest', async () => {
    mockPortfolio.mockResolvedValue(portfolio(['AAPL', 'BAD', 'MSFT']))
    mockProfile.mockImplementation(async (s: string) => { if (s === 'BAD') throw new Error('yahoo down'); return profile('Technology') })
    mockBars.mockImplementation(async (s: string) => { if (s === 'BAD') throw new Error('yahoo down'); return BARS })
    const out = await loadInsights(SB, 'u1', TODAY)
    expect(out.map(i => i.ticker)).toEqual(['AAPL', 'BAD', 'MSFT'])
    expect(out[1]).toEqual({ ticker: 'BAD', sector: null, change1w: null, change1m: null, changeYtd: null })
    expect(out[0].sector).toBe('Tecnología')
    expect(out[2].changeYtd).toBeCloseTo(0.32, 6)
    expect(store.has('insights:sector:v1:BAD')).toBe(false) // a failure is not cached
  })

  it('only the sector failing keeps the changes, and the other way round', async () => {
    mockProfile.mockRejectedValue(new Error('no profile'))
    const [a] = await loadInsights(SB, 'u1', TODAY)
    expect(a.sector).toBeNull()
    expect(a.changeYtd).toBeCloseTo(0.32, 6)
    store.clear()
    mockProfile.mockResolvedValue(profile('Energy'))
    mockBars.mockRejectedValue(new Error('no bars'))
    const [b] = await loadInsights(SB, 'u1', TODAY)
    expect(b).toEqual({ ticker: 'AAPL', sector: 'Energía', change1w: null, change1m: null, changeYtd: null })
  })

  it('fetches at most 60 tickers, with limited concurrency', async () => {
    const tickers = Array.from({ length: 75 }, (_, i) => `T${i}`)
    mockPortfolio.mockResolvedValue(portfolio(tickers))
    let running = 0
    let peak = 0
    mockBars.mockImplementation(async () => {
      running++
      peak = Math.max(peak, running)
      await new Promise(r => setTimeout(r, 1))
      running--
      return BARS
    })
    const out = await loadInsights(SB, 'u1', TODAY)
    expect(out).toHaveLength(60)
    expect(out.map(i => i.ticker)).toEqual(tickers.slice(0, 60))
    expect(mockBars).toHaveBeenCalledTimes(60)
    expect(peak).toBeGreaterThan(1)
    expect(peak).toBeLessThanOrEqual(5)
  })

  it('an empty portfolio is an empty list', async () => {
    mockPortfolio.mockResolvedValue(portfolio([]))
    expect(await loadInsights(SB, 'u1', TODAY)).toEqual([])
  })

  it('a portfolio read failure is thrown to the caller', async () => {
    mockPortfolio.mockRejectedValue(new Error('db down'))
    await expect(loadInsights(SB, 'u1', TODAY)).rejects.toThrow('db down')
  })
})
