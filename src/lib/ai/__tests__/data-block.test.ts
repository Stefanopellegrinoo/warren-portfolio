// odd/tasks/ai-experience.md S2, T2a + S7, T2f: the display block (quotes, with its source) trimmed from a tool result.
import { describe, it, expect } from 'vitest'
import { toDataBlock } from '../data-block'

const stock = (ticker: string, over: Record<string, unknown> = {}) => ({
  id: 'p1', user_id: 'u1', ticker, quantity: 10, avg_cost: 5, total_invested: 50, version: 3,
  current_price: 6, market_value: 60, pnl: 10, pnl_pct: 0.2, day_change: 1.5, day_change_pct: 0.031, ...over,
})
const portfolio = (positions: unknown[], onPositions: unknown[] = [], total = 100) => ({ positions, onPositions, summary: { total_market_value: total }, currencies: { fx: {} } })
const quote = (ticker: string, over: Record<string, unknown> = {}) => ({ ticker, price: 7.5, change: 0.06, change_pct: 0.8, last_updated: '2026-12-05T15:00:00.000Z', extended: null, ...over })

describe('toDataBlock: get_portfolio', () => {
  // S7: the user's own data is never a card.
  it.each([
    ['a portfolio with positions', portfolio([stock('BCBA:GGAL')], [stock('ONA')], 120)],
    ['an empty portfolio', portfolio([], [])],
    ['an error result', { error: 'No pude leer ese dato.' }],
    ['null', null],
  ])('is null for %s', (_n, result) => {
    expect(toDataBlock('get_portfolio', result)).toBeNull()
  })
})

describe('toDataBlock: get_quotes', () => {
  it('trims a quote and converts change_pct from percent to a fraction', () => {
    expect(toDataBlock('get_quotes', [quote('AAPL', { price: 200.5, change_pct: 3.1 })])).toEqual({
      kind: 'quotes',
      source: 'Yahoo Finance',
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
