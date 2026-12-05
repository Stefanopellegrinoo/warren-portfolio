// odd/tasks/ai-experience.md S2, T2a: the display blocks (positions, quotes) trimmed from a tool result.
import { describe, it, expect } from 'vitest'
import { toDataBlock } from '../data-block'

const stock = (ticker: string, over: Record<string, unknown> = {}) => ({
  id: 'p1', user_id: 'u1', ticker, quantity: 10, avg_cost: 5, total_invested: 50, version: 3,
  current_price: 6, market_value: 60, pnl: 10, pnl_pct: 0.2, day_change: 1.5, day_change_pct: 0.031, ...over,
})
const portfolio = (positions: unknown[], onPositions: unknown[] = [], total = 100) => ({ positions, onPositions, summary: { total_market_value: total }, currencies: { fx: {} } })
const quote = (ticker: string, over: Record<string, unknown> = {}) => ({ ticker, price: 7.5, change: 0.06, change_pct: 0.8, last_updated: '2026-12-05T15:00:00.000Z', extended: null, ...over })

describe('toDataBlock: get_portfolio', () => {
  it('trims a position to the display fields, weight over the portfolio total (cash included), and drops ids and bookkeeping', () => {
    expect(toDataBlock('get_portfolio', portfolio([stock('BCBA:GGAL')], [], 120))).toEqual({
      kind: 'positions',
      items: [{ ticker: 'BCBA:GGAL', market: 'BCBA', assetType: 'ACCION', valueUsd: 60, weight: 0.5, dayChangePct: 0.031, pnlUsd: 10, pnlPct: 0.2 }],
    })
  })

  it('keeps percents as they come (fractions) and gives a ticker without exchange prefix market null', () => {
    const [item] = (toDataBlock('get_portfolio', portfolio([stock('AAPL', { day_change_pct: -0.0125, pnl_pct: -0.1 })])) as unknown as { items: Record<string, unknown>[] }).items
    expect(item).toMatchObject({ ticker: 'AAPL', market: null, dayChangePct: -0.0125, pnlPct: -0.1 })
  })

  it('lists ONs after the same rules with assetType ON, all sorted by value, largest first', () => {
    const block = toDataBlock('get_portfolio', portfolio([stock('AAPL', { market_value: 30 })], [stock('ONA', { market_value: 60 })], 100))
    expect(block?.items.map(i => [i.ticker, (i as { assetType: string }).assetType])).toEqual([['ONA', 'ON'], ['AAPL', 'ACCION']])
  })

  it('a position without a price keeps null amounts and nulls last; no NaN or undefined', () => {
    const block = toDataBlock('get_portfolio', portfolio([stock('SIN', { current_price: undefined, market_value: undefined, pnl: undefined, pnl_pct: undefined, day_change_pct: undefined }), stock('AAPL')]))
    expect(block?.items.map(i => i.ticker)).toEqual(['AAPL', 'SIN'])
    expect(block?.items[1]).toEqual({ ticker: 'SIN', market: null, assetType: 'ACCION', valueUsd: null, weight: null, dayChangePct: null, pnlUsd: null, pnlPct: null })
    expect(JSON.parse(JSON.stringify(block))).toEqual(block)
  })

  it('without a usable summary total the weight is over the positions\' own value', () => {
    const body = { positions: [stock('A', { market_value: 30 }), stock('B', { market_value: 10 })], onPositions: [] }
    expect(toDataBlock('get_portfolio', body)?.items.map(i => (i as { weight: number }).weight)).toEqual([0.75, 0.25])
  })

  it('caps at 50 positions, keeping the largest', () => {
    const many = Array.from({ length: 60 }, (_, i) => stock(`T${i}`, { market_value: i + 1 }))
    const block = toDataBlock('get_portfolio', portfolio(many, [], 1000))
    expect(block?.items).toHaveLength(50)
    expect(block?.items[0]).toMatchObject({ ticker: 'T59' })
    expect(block?.items.at(-1)).toMatchObject({ ticker: 'T10' })
  })

  it.each([
    ['an empty portfolio', portfolio([], [])],
    ['an error result', { error: 'No pude leer ese dato.' }],
    ['null', null],
    ['a result without positions', { secret: 'x' }],
    ['positions that are not rows', portfolio([null, 5, 'x', {}])],
  ])('is null for %s', (_n, result) => {
    expect(toDataBlock('get_portfolio', result)).toBeNull()
  })
})

describe('toDataBlock: get_quotes', () => {
  it('trims a quote and converts change_pct from percent to a fraction', () => {
    expect(toDataBlock('get_quotes', [quote('AAPL', { price: 200.5, change_pct: 3.1 })])).toEqual({
      kind: 'quotes',
      items: [{ ticker: 'AAPL', price: 200.5, currency: 'USD', changePct: 0.031, updatedAt: '2026-12-05T15:00:00.000Z' }],
    })
  })

  it('a negative percent stays negative; a missing one is null; crypto pairs are USDT', () => {
    const block = toDataBlock('get_quotes', [quote('BTCUSDT', { change_pct: -0.5, last_updated: null }), quote('X', { change_pct: null })])
    expect(block?.items).toEqual([
      { ticker: 'BTCUSDT', price: 7.5, currency: 'USDT', changePct: -0.005, updatedAt: null },
      { ticker: 'X', price: 7.5, currency: 'USD', changePct: null, updatedAt: '2026-12-05T15:00:00.000Z' },
    ])
  })

  it('skips tickers with no quote, rows that are not quotes and keeps the order; all skipped is null', () => {
    const block = toDataBlock('get_quotes', [quote('A'), { ticker: 'B', price: null, unavailable: true }, 7, null, quote('C')])
    expect(block?.items.map(i => i.ticker)).toEqual(['A', 'C'])
    expect(toDataBlock('get_quotes', [{ ticker: 'B', price: null, unavailable: true }])).toBeNull()
  })

  it('caps at 20 quotes', () => {
    expect(toDataBlock('get_quotes', Array.from({ length: 30 }, (_, i) => quote(`T${i}`)))?.items).toHaveLength(20)
  })

  it.each([['an error result', { error: 'Entrada inválida.' }], ['an empty list', []], ['null', null], ['a string', 'x']])('is null for %s', (_n, result) => {
    expect(toDataBlock('get_quotes', result)).toBeNull()
  })
})

describe('toDataBlock: other tools', () => {
  it.each(['get_transactions', 'get_closed_trades', 'get_price_alerts', 'propose_price_alert', 'nope'])('is null for %s', name => {
    expect(toDataBlock(name, [quote('A')])).toBeNull()
    expect(toDataBlock(name, portfolio([stock('A')]))).toBeNull()
  })
})
