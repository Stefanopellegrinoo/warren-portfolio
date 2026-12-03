import { describe, it, expect, vi } from 'vitest'

vi.mock('@/lib/stock-splits', () => ({ loadSplits: async () => new Map() }))
vi.mock('@/lib/yahoo-finance', () => ({
  fetchQuotesWithFallback: async () => new Map([['AAPL', { ticker: 'AAPL', price: 150, change: 1, changePercent: 0.01, previousClose: 149 }]]),
}))
vi.mock('@/lib/data912-client', () => ({ fetchONQuotesWithFallback: async () => new Map() }))
const mockCtx = vi.fn()
const mockViews = vi.fn()
vi.mock('@/lib/currency-views', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/lib/currency-views')>()),
  loadCurrencyContext: (...a: unknown[]) => mockCtx(...a),
  currencyViewsFor: (...a: unknown[]) => mockViews(...a),
}))

const { loadPositionsPayload } = await import('../positions-payload')
const { ledgerSupabase, trade, movement } = await import('@/lib/__tests__/fixtures/ledger-supabase')

const supabase = ledgerSupabase({ transactions: [trade({ quantity: 2 }), trade({ ticker: 'MISS', quantity: 5 })], cash_movements: [movement({ amount: 1000 })] })

describe('loadPositionsPayload', () => {
  it('values the ledger and adds the currency views, cacheable when the dollar is fresh', async () => {
    mockCtx.mockResolvedValue({ fx: {}, ratios: new Map() })
    mockViews.mockResolvedValue({ version: 1 })

    const { body, cacheable } = await loadPositionsPayload(supabase, 'u1', '2026-10-22')

    expect(body.positions.map(p => p.ticker).sort()).toEqual(['AAPL', 'MISS'])
    expect(body.unpricedTickers).toEqual(['MISS'])
    expect(body.currencies).toEqual({ version: 1 })
    expect(cacheable?.currencies).toEqual({ version: 1 })
  })

  it('is not cacheable with a stale dollar or without currency views', async () => {
    mockCtx.mockResolvedValue({ fx: {}, ratios: new Map(), stale: true })
    expect((await loadPositionsPayload(supabase, 'u1', '2026-10-22')).cacheable).toBeNull()

    vi.spyOn(console, 'error').mockImplementation(() => {})
    mockCtx.mockResolvedValue({ fx: {}, ratios: new Map() })
    mockViews.mockRejectedValue(new Error('fx down'))
    const out = await loadPositionsPayload(supabase, 'u1', '2026-10-22')
    expect('currencies' in out.body).toBe(false)
    expect(out.cacheable).toBeNull()
  })

  it('an empty portfolio is the cash-only summary and is never cacheable', async () => {
    mockCtx.mockResolvedValue({ fx: {}, ratios: new Map() })
    mockViews.mockResolvedValue({ version: 1 })

    const out = await loadPositionsPayload(ledgerSupabase({ cash_movements: [movement({ amount: 300 })] }), 'u1', '2026-10-22')

    expect(out.body.positions).toEqual([])
    expect(out.body.summary.total_market_value).toBe(300)
    expect('unpricedCount' in out.body).toBe(false)
    expect(out.cacheable).toBeNull()
  })
})
