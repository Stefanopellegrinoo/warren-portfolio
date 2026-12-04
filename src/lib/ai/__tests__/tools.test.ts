import { describe, it, expect, vi, beforeEach } from 'vitest'
import { ALERT_ERRORS } from '@/lib/chart/alert-condition'

const h = vi.hoisted(() => ({
  loadPositionsPayload: vi.fn(),
  getFullPortfolio: vi.fn(),
  getQuote: vi.fn(),
  cached: vi.fn(),
  loadSplits: vi.fn(),
  createServiceClient: vi.fn(() => { throw new Error('service client used') }),
}))
vi.mock('@/lib/positions-payload', () => ({ loadPositionsPayload: h.loadPositionsPayload }))
vi.mock('@/lib/portfolio-engine', () => ({ getFullPortfolio: h.getFullPortfolio }))
vi.mock('@/lib/market-data', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/lib/market-data')>()),
  getMarketDataProvider: () => ({ getQuote: h.getQuote }),
}))
vi.mock('@/lib/cache', () => ({ cached: h.cached }))
vi.mock('@/lib/stock-splits', () => ({ loadSplits: h.loadSplits }))
vi.mock('@/lib/supabase-server', () => ({ createServiceClient: h.createServiceClient }))

const { AI_TOOLS, executeTool } = await import('../tools')

/** A Supabase query builder that records its calls and resolves to `result`. */
function fakeSupabase(result: { data: unknown; error?: unknown; count?: number | null }) {
  const calls: [string, ...unknown[]][] = []
  const b: any = new Proxy({}, {
    get: (_t, prop: string) => {
      if (prop === 'then') return (res: any, rej: any) => Promise.resolve({ error: null, count: null, ...result }).then(res, rej)
      return (...args: unknown[]) => { calls.push([prop, ...args]); return b }
    },
  })
  return { supabase: { from: (t: string) => { calls.push(['from', t]); return b } } as any, calls }
}
// Explicit column lists (odd/tasks/ai-guardrails.md S5): never `*`, and no id, user_id or avg_cost_after.
const TX_COLUMNS = 'date, ticker, operation, quantity, price, commission, total, notes, asset_type, moneda, trade_currency, trade_quantity, trade_price, trade_commission, cedear_ratio, fx_mep, fx_ccl, needs_review, review_note'
const ALERT_COLUMNS = 'ticker, type, operator, value, name, status, source, target, timeframe, periods, created_at, triggered_at'
const ctxWith = (supabase: any) => ({ supabase, userId: 'u1' })
const idle = () => ctxWith(fakeSupabase({ data: [] }).supabase)

beforeEach(() => {
  vi.clearAllMocks()
  h.cached.mockImplementation(async (_k: string, _ttl: number, fn: () => unknown) => fn())
  h.loadSplits.mockResolvedValue(new Map())
})

describe('AI_TOOLS', () => {
  it('lists the six tools, each an object schema with an English description', () => {
    expect(AI_TOOLS.map(t => t.name)).toEqual(['get_portfolio', 'get_quotes', 'get_transactions', 'get_closed_trades', 'get_price_alerts', 'propose_price_alert'])
    for (const t of AI_TOOLS) {
      expect(t.inputSchema.type).toBe('object')
      expect(t.description).toMatch(/USD/)
    }
  })

  it('says the alert is only created after the user confirms', () => {
    expect(AI_TOOLS.find(t => t.name === 'propose_price_alert')!.description).toMatch(/confirm/i)
  })
})

describe('executeTool', () => {
  it('answers an unknown tool without throwing', async () => {
    expect(await executeTool('delete_everything', {}, idle())).toEqual({ error: 'Herramienta desconocida.' })
  })

  it('get_portfolio returns the shared payload read with the session client and the user', async () => {
    const ctx = idle()
    const body = { positions: [], onPositions: [], summary: { total_market_value: 5 }, unpricedCount: 0, unpricedTickers: [] }
    h.loadPositionsPayload.mockResolvedValue({ body, cacheable: null })

    expect(await executeTool('get_portfolio', {}, ctx)).toEqual(body)
    expect(h.loadPositionsPayload).toHaveBeenCalledWith(ctx.supabase, 'u1', expect.stringMatching(/^\d{4}-\d{2}-\d{2}$/))
    expect(h.createServiceClient).not.toHaveBeenCalled()
  })

  it('get_quotes uppercases, dedupes, uses the 15 s quote cache and marks a failed ticker unavailable', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {})
    h.getQuote.mockImplementation(async (t: string) => {
      if (t === 'NOPE') throw new Error('not found')
      return { ticker: t, price: 150, change: 1.5, changePercent: 1, previousClose: 148.5, updatedAt: '2026-10-22T15:00:00Z', extended: null }
    })

    const out = await executeTool('get_quotes', { tickers: ['aapl', 'AAPL', 'nope'] }, idle())

    expect(out).toEqual([
      { ticker: 'AAPL', price: 150, change: 1.5, change_pct: 1, last_updated: '2026-10-22T15:00:00Z', extended: null },
      { ticker: 'NOPE', price: null, change: 0, change_pct: null, last_updated: null, extended: null, unavailable: true },
    ])
    expect(h.cached.mock.calls.map(c => [c[0], c[1]])).toEqual([['quote:AAPL', 15], ['quote:NOPE', 15]])
  })

  it('get_quotes maps the extended-hours quote like /api/quote', async () => {
    h.getQuote.mockResolvedValue({ ticker: 'AAPL', price: 150, change: 0, changePercent: 0, previousClose: 150, updatedAt: 'x', extended: { session: 'pre', price: 151, changePercent: 0.7 } })
    const [q] = await executeTool('get_quotes', { tickers: ['AAPL'] }, idle()) as any[]
    expect(q.extended).toEqual({ session: 'pre', price: 151, change_pct: 0.7 })
  })

  it.each([
    [{}, 'tickers'],
    [{ tickers: [] }, 'tickers'],
    [{ tickers: Array.from({ length: 21 }, (_, i) => `T${i}`) }, 'tickers'],
    [{ tickers: [5] }, 'tickers.0'],
  ])('get_quotes rejects %j', async (input, path) => {
    const out = await executeTool('get_quotes', input, idle()) as { error: string }
    expect(out.error).toContain(path)
    expect(h.getQuote).not.toHaveBeenCalled()
  })

  it('get_transactions queries the user\'s rows newest first with the page range, the ticker filter and after_splits', async () => {
    const { supabase, calls } = fakeSupabase({ data: [{ id: 't1', ticker: 'AAPL', date: '2020-01-01', operation: 'COMPRA', quantity: 1, price: 100 }, { id: 't2', ticker: 'MSFT', date: '2026-01-01' }], count: 7 })
    h.loadSplits.mockResolvedValue(new Map([['AAPL', [{ ex_date: '2020-08-31', ratio: 4 }]]]))

    const out = await executeTool('get_transactions', { ticker: 'aapl', limit: 2, offset: 4 }, ctxWith(supabase)) as any

    expect(calls).toContainEqual(['from', 'transactions'])
    expect(calls).toContainEqual(['eq', 'user_id', 'u1'])
    expect(calls).toContainEqual(['eq', 'ticker', 'AAPL'])
    expect(calls).toContainEqual(['range', 4, 5])
    expect(calls).toContainEqual(['select', TX_COLUMNS, { count: 'exact' }])
    expect(JSON.stringify(calls)).not.toContain('"*"')
    expect(out.total).toBe(7)
    expect(out.data).toHaveLength(2)
    expect(out.data[0].id).toBe('t1')
    expect(out.data[1]).toEqual({ id: 't2', ticker: 'MSFT', date: '2026-01-01' })
    expect(h.createServiceClient).not.toHaveBeenCalled()
  })

  it('get_transactions defaults to 50 rows from the start and serves rows without after_splits when splits are unreadable', async () => {
    vi.spyOn(console, 'warn').mockImplementation(() => {})
    const { supabase, calls } = fakeSupabase({ data: [{ id: 't1' }], count: 1 })
    h.loadSplits.mockRejectedValue(new Error('down'))

    const out = await executeTool('get_transactions', {}, ctxWith(supabase)) as any

    expect(calls).toContainEqual(['range', 0, 49])
    expect(calls.some(c => c[0] === 'eq' && c[1] === 'ticker')).toBe(false)
    expect(out).toEqual({ data: [{ id: 't1' }], total: 1 })
  })

  it.each([{ limit: 0 }, { limit: 101 }, { limit: 1.5 }, { offset: -1 }, { ticker: 5 }])('get_transactions rejects %j', async (input) => {
    const { supabase, calls } = fakeSupabase({ data: [] })
    const out = await executeTool('get_transactions', input, ctxWith(supabase)) as { error: string }
    expect(out.error).toMatch(/^Entrada inválida/)
    expect(calls).toEqual([])
  })

  it('get_closed_trades returns the ledger sales newest first, filtered and limited, with the count', async () => {
    const ctx = idle()
    h.getFullPortfolio.mockResolvedValue({ stockClosedTrades: [
      { ticker: 'AAPL', pnl: 1 }, { ticker: 'MSFT', pnl: 2 }, { ticker: 'AAPL', pnl: 3 },
    ] })

    expect(await executeTool('get_closed_trades', { ticker: 'aapl', limit: 1 }, ctx)).toEqual({ data: [{ ticker: 'AAPL', pnl: 3 }], count: 2 })
    expect(h.getFullPortfolio).toHaveBeenCalledWith(ctx.supabase, 'u1', expect.stringMatching(/^\d{4}-\d{2}-\d{2}$/))
    expect(await executeTool('get_closed_trades', {}, ctx)).toMatchObject({ count: 3 })
    expect(h.createServiceClient).not.toHaveBeenCalled()
  })

  // ai-guardrails L7: data minimization, in the spirit of S5: the model gets no row ids or user ids.
  it('get_closed_trades drops id and user_id from each trade returned to the model', async () => {
    h.getFullPortfolio.mockResolvedValue({ stockClosedTrades: [
      { id: 't1', user_id: 'u1', ticker: 'AAPL', pnl: 1 }, { id: 't2', user_id: 'u1', ticker: 'MSFT', pnl: 2 },
    ] })
    expect(await executeTool('get_closed_trades', {}, idle())).toEqual({ data: [{ ticker: 'MSFT', pnl: 2 }, { ticker: 'AAPL', pnl: 1 }], count: 2 })
  })

  it('get_closed_trades rejects a limit out of range', async () => {
    expect(await executeTool('get_closed_trades', { limit: 101 }, idle())).toMatchObject({ error: expect.stringMatching(/^Entrada inválida/) })
    expect(h.getFullPortfolio).not.toHaveBeenCalled()
  })

  it('get_price_alerts reads the user\'s alerts, newest first, optionally for one ticker', async () => {
    const { supabase, calls } = fakeSupabase({ data: [{ id: 'a1' }] })

    expect(await executeTool('get_price_alerts', { ticker: 'BCBA:GGAL' }, ctxWith(supabase))).toEqual({ alerts: [{ id: 'a1' }] })
    expect(calls).toEqual([['from', 'price_alerts'], ['select', ALERT_COLUMNS], ['eq', 'user_id', 'u1'], ['eq', 'ticker', 'BCBA:GGAL'], ['order', 'created_at', { ascending: false }]])
    expect(h.createServiceClient).not.toHaveBeenCalled()
  })

  it('logs an unexpected failure and answers a generic error', async () => {
    const err = vi.spyOn(console, 'error').mockImplementation(() => {})
    const { supabase } = fakeSupabase({ data: null, error: { message: 'boom' } })

    expect(await executeTool('get_price_alerts', {}, ctxWith(supabase))).toEqual({ error: 'No pude leer ese dato.' })
    expect(err).toHaveBeenCalled()

    h.loadPositionsPayload.mockRejectedValue(new Error('x'))
    expect(await executeTool('get_portfolio', {}, idle())).toEqual({ error: 'No pude leer ese dato.' })
  })
})

describe('propose_price_alert', () => {
  const proposal = { ticker: 'BCBA:GGAL', name: 'GGAL a 10', operator: 'crosses_below', source: 'price', target: 'value', value: 10 }

  it('returns the parsed create body of a valid alert and writes nothing', async () => {
    const { supabase, calls } = fakeSupabase({ data: [] })

    const out = await executeTool('propose_price_alert', proposal, ctxWith(supabase))

    expect(out).toEqual({
      valid: true,
      alert: { ticker: 'BCBA:GGAL', type: 'price', name: 'GGAL a 10', color: null, source: 'price', target: 'value', operator: 'crosses_below', value: 10, timeframe: null, periods: null },
    })
    expect(calls).toEqual([])
    expect(h.createServiceClient).not.toHaveBeenCalled()
  })

  it('accepts an indicator condition with its timeframe and periods', async () => {
    const out = await executeTool('propose_price_alert', { ticker: 'AAPL', name: 'RSI', operator: 'crosses_above', source: 'rsi.rsi', target: 'value', value: 70, timeframe: '1d', periods: { rsi: 14 } }, idle())
    expect(out).toMatchObject({ valid: true, alert: { source: 'rsi.rsi', timeframe: '1d', periods: { rsi: 14 } } })
  })

  it('reports the existing validation message of an invalid proposal', async () => {
    expect(await executeTool('propose_price_alert', { ...proposal, operator: 'sideways' }, idle())).toEqual({ valid: false, error: ALERT_ERRORS.operator })
    expect(await executeTool('propose_price_alert', { ...proposal, value: undefined }, idle())).toEqual({ valid: false, error: ALERT_ERRORS.required })
    expect(await executeTool('propose_price_alert', { ...proposal, source: 'rsi.rsi' }, idle())).toEqual({ valid: false, error: ALERT_ERRORS.timeframe })
  })

  it('rejects an input that is not an object', async () => {
    expect(await executeTool('propose_price_alert', 'GGAL', idle())).toEqual({ error: 'Entrada inválida.' })
  })
})
