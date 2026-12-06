// odd/tasks/ai-experience.md T6 (S5): each definition is pinned to the code that computes the figure it explains.
import { describe, it, expect } from 'vitest'
import type { PortfolioSummary } from '@/types'
import type { Amounts, Currency, CurrencyViews } from '@/lib/multicurrency'
import { CURRENCIES, headline } from '@/lib/resumen/currency'
import { calculatePortfolioSummary } from '@/lib/portfolio-engine'
import { enrichPositionsForStats } from '@/lib/position-stats'
import { computeTradeStats } from '@/lib/trade-stats'
import { classResultDefinition, explainQuestion, headlineDefinition, statsDefinition, type HeadlineFigure, type StatsKpi } from '../explain'

const FIGURES: HeadlineFigure[] = ['total', 'day', 'open', 'realized', 'capital']
const KPIS: StatsKpi[] = ['totalResult', 'winRate', 'bestOperation', 'worstOperation', 'income', 'salesCount', 'avgWin', 'avgLoss', 'profitFactor', 'holding']
const a = (ARS: number, MEP: number, CCL: number): Amounts => ({ ARS, MEP, CCL })

// ── Resumen: both branches of headline() ──
const position = { ticker: 'AAPL', quantity: 10, total_invested: 1000, avg_cost: 100 } as never
const quote = { ticker: 'AAPL', price: 120, change: 2, changePercent: 0.017, previousClose: 118 } as never
const engine: PortfolioSummary = calculatePortfolioSummary([position], [], new Map([['AAPL', quote]]), new Map(), 50, 30, 0).summary

const views = {
  version: 1,
  fx: { mep: 1500, ccl: 1600, mepDate: '2026-10-21', cclDate: '2026-10-21' },
  positions: {},
  totals: {
    value: a(2_440_000, 1626, 1525), stocks: a(780_000, 520, 487.5), ons: a(1_500_000, 1000, 937.5), cash: a(160_000, 106.67, 100),
    invested: a(800_000, 650, 560), openPnl: a(1_480_000, 870, 865), openPnlPct: a(1.85, 1.338, 1.545), realized: a(12_500, 12.5, 10),
    dayChange: a(30_000, 20, 18.75), dayChangePct: a(0.0375, 0.0308, 0.0335),
  },
  estimated: true,
} as unknown as CurrencyViews

describe('headline definitions: without currency views (the engine summary, in dollars)', () => {
  const h = headline(engine, null, 'MEP')

  it('the figures are what the definitions say', () => {
    expect(h.prefix).toBe('US$')
    expect(h.total).toBe(10 * 120 + 50) // value of the positions plus cash
    expect(h.openPnl).toBe(10 * 120 - 1000) // value minus cost
    expect(h.dayPnl).toBe(10 * 2) // each quote's move times its quantity
    expect(h.dayPnlPct).toBeCloseTo(20 / (1200 - 20), 10) // over yesterday's value, cash left out
    expect(h.realized).toBe(30) // the sales only
    expect(h.capital).toBe(1000 + 50) // cost plus cash
  })

  it('the realized definition matches the label of this branch: sales only', () => {
    expect(h.realizedLabel).toBe('Resultado realizado')
    expect(headlineDefinition('realized', false, 'MEP')).toContain('No incluye dividendos ni cupones')
  })

  it('every figure is in dollars and ignores the selected currency', () => {
    for (const f of FIGURES) {
      const text = headlineDefinition(f, false, 'MEP')
      expect(text).toBe(headlineDefinition(f, false, 'ARS'))
      expect(text).toContain('dólares')
      expect(text).not.toMatch(/MEP|cable|pesos/)
    }
  })
})

describe('headline definitions: with currency views (the selected currency)', () => {
  it.each(CURRENCIES.map(c => c.id))('%s: the figures are the views of that currency, and the text names it', (id: Currency) => {
    const h = headline(engine, views, id)
    expect(h.prefix).toBe(CURRENCIES.find(c => c.id === id)!.prefix)
    expect(h.total).toBe(views.totals.value[id])
    expect(h.dayPnl).toBe(views.totals.dayChange[id])
    expect(h.capital).toBe(views.totals.invested[id] + views.totals.cash[id])
    const name = { ARS: 'pesos', MEP: 'dólares MEP', CCL: 'dólares cable (CCL)' }[id]
    for (const f of FIGURES) expect(headlineDefinition(f, true, id)).toContain(`en ${name}`)
  })

  it('the realized definition matches the label of this branch: with dividends and coupons', () => {
    expect(headline(engine, views, 'MEP').realizedLabel).toBe('Realizado, con dividendos y cupones')
    expect(headlineDefinition('realized', true, 'MEP')).toContain('dividendos y cupones')
  })

  it('the two branches differ in what they say, not only in the currency', () => {
    for (const f of FIGURES) expect(headlineDefinition(f, true, 'MEP')).not.toBe(headlineDefinition(f, false, 'MEP'))
    expect(headlineDefinition('open', true, 'MEP')).toContain('dólar de la fecha')
    expect(headlineDefinition('day', true, 'MEP')).toContain('movimiento del propio dólar no está incluido')
  })

  it('pesos are not divided by a dollar, the dollars are', () => {
    expect(headlineDefinition('total', true, 'ARS')).not.toContain('se divide')
    expect(headlineDefinition('total', true, 'MEP')).toContain('se divide por el dólar MEP de hoy')
    expect(headlineDefinition('total', true, 'CCL')).toContain('se divide por el dólar cable de hoy')
  })

  it('"Costo + caja" says it is not the money put in', () => {
    for (const hasViews of [true, false]) expect(headlineDefinition('capital', hasViews, 'MEP')).toContain('No es la plata que pusiste')
  })
})

// ── Rendimiento ──
describe('statistics definitions: pinned to the closed-trade math', () => {
  const sales = [
    { pnl: 10, close_date: '2026-01-05', days_held: 10 },
    { pnl: 30, close_date: '2026-01-20', days_held: 21 },
    { pnl: -20, close_date: '2026-02-02', days_held: 30 },
    { pnl: 0, close_date: '2026-02-03', days_held: null },
  ]
  const s = computeTradeStats(sales)

  it('win rate: sales with a gain over all sales (a sale at 0 is not a gain)', () => {
    expect(s.winRate).toBe(2 / 4)
    expect(statsDefinition('winRate', 'stocks')).toContain('ventas con resultado positivo sobre el total de ventas')
  })

  it('average gain and loss: the sum of the winning (losing) sales over their count', () => {
    expect(s.avgWin).toBe(20)
    expect(s.avgLoss).toBe(-20)
    expect(statsDefinition('avgWin', 'stocks')).toContain('suma de esas ganancias dividida por su cantidad')
    expect(statsDefinition('avgLoss', 'stocks')).toContain('suma de esas pérdidas dividida por su cantidad')
  })

  it('profit factor: gross profit over gross loss (9 gains of 10 against a loss of 100 is 0.9)', () => {
    expect(s.profitFactor).toBe(40 / 20)
    expect(computeTradeStats([...Array(9).fill({ pnl: 10, close_date: '2026-01-01' }), { pnl: -100, close_date: '2026-01-02' }]).profitFactor).toBeCloseTo(0.9, 10)
    expect(statsDefinition('profitFactor', 'ons')).toContain('ganancias brutas de tus ventas sobre sus pérdidas brutas')
  })

  it('profit factor without losing sales is not a number: the screen shows ∞ with winners', () => {
    expect(computeTradeStats([{ pnl: 5, close_date: '2026-01-01' }]).profitFactor).toBeNull()
    expect(statsDefinition('profitFactor', 'stocks')).toContain('∞')
  })

  it('holding: the mean of the days held, rounded, with the minimum and maximum', () => {
    expect(s.avgHoldingDays).toBe(Math.round((10 + 21 + 30) / 3))
    expect([s.minHoldingDays, s.maxHoldingDays]).toEqual([10, 30])
    expect(statsDefinition('holding', 'stocks')).toMatch(/promedio.*redondeado.*mínima y la máxima/)
  })

  it('sales count: one per sale', () => {
    expect(s.totalTrades).toBe(4)
    expect(statsDefinition('salesCount', 'stocks')).toContain('cada venta cuenta una vez')
  })
})

describe('statistics definitions: pinned to the valuation rule', () => {
  it('a stock without a quote is valued at cost, with no open result', () => {
    const { positions, totals } = enrichPositionsForStats([{ ticker: 'BCBA:GGAL', quantity: 10, avg_cost: 100, total_invested: 1000 }], new Map())
    expect(positions[0].market_value).toBe(1000)
    expect(totals.openPnl).toBe(0)
    expect(statsDefinition('totalResult', 'stocks')).toContain('se valúa a su costo, sin resultado abierto')
  })

  it('the total result is the open result plus the realized one, with the income of its class', () => {
    expect(statsDefinition('totalResult', 'stocks')).toMatch(/dividendos cobrados/)
    expect(statsDefinition('totalResult', 'ons')).toMatch(/cupones cobrados/)
    expect(statsDefinition('totalResult', 'ons')).toContain('último cierre')
  })

  it('income is "Dividendos cobrados" on stocks and "Cupones cobrados" on ONs, already inside the realized result', () => {
    expect(statsDefinition('income', 'stocks')).toContain('dividendos')
    expect(statsDefinition('income', 'ons')).toContain('cupones automáticos')
    expect(statsDefinition('income', 'ons')).toContain('incluida en el resultado realizado')
  })

  it('the worst operation only exists when something lost', () => {
    expect(statsDefinition('worstOperation', 'stocks')).toContain('solo si perdió')
  })

  it('the class results of the whole portfolio are open plus realized, in the currency chosen in Resumen', () => {
    const t = views.totals
    expect(t.openPnl.MEP + t.realized.MEP).toBe(882.5)
    expect(classResultDefinition('stocks', 'MEP')).toContain('en dólares MEP (la moneda que elegiste en Resumen)')
    expect(classResultDefinition('ons', 'ARS')).toContain('en pesos (la moneda que elegiste en Resumen)')
    expect(classResultDefinition('ons', 'ARS')).toContain('amortizaciones son capital devuelto')
  })
})

describe('every figure has one definition', () => {
  it('none is empty, repeated or unfinished', () => {
    const all = [
      ...FIGURES.flatMap(f => [true, false].map(v => headlineDefinition(f, v, 'MEP'))),
      ...KPIS.flatMap(k => (['stocks', 'ons'] as const).map(s => statsDefinition(k, s))),
      classResultDefinition('stocks', 'MEP'), classResultDefinition('ons', 'MEP'),
    ]
    for (const text of all) { expect(text.length).toBeGreaterThan(40); expect(text).not.toMatch(/undefined|\[object/) }
    // The same wording for two figures would mean one was not written from its own code.
    const distinct = new Set(KPIS.map(k => statsDefinition(k, 'stocks')))
    expect(distinct.size).toBe(KPIS.length)
  })
})

describe('explainQuestion', () => {
  it('is plain Spanish with the label, the value shown and the definition', () => {
    expect(explainQuestion('Resultado abierto', 'US$ −1.500,00 (−1,00 %)', 'Lo que valen hoy menos lo que costaron.'))
      .toBe('Explicame Resultado abierto: US$ −1.500,00 (−1,00 %). En Warren se calcula así: Lo que valen hoy menos lo que costaron. ¿De dónde sale en mi cartera?')
  })

  it('never passes 4000 characters: the definition is cut, the question around it stays', () => {
    const q = explainQuestion('X', '1', 'a'.repeat(9000))
    expect(q.length).toBe(4000)
    expect(q.startsWith('Explicame X: 1. En Warren se calcula así: aaa')).toBe(true)
    expect(q.endsWith('…. ¿De dónde sale en mi cartera?')).toBe(true)
  })

  it('the longest real question is well under the limit', () => {
    for (const f of FIGURES) expect(explainQuestion('Valor de la cartera', '$ 2.440.000,00', headlineDefinition(f, true, 'CCL')).length).toBeLessThan(1000)
  })
})
