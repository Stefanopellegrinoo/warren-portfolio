// odd/tasks/ai-experience.md T6 (S5): "Explicar" on the KPIs of the stocks and ONs tabs.
import { describe, it, expect, vi, afterEach } from 'vitest'
import { createRoot } from 'react-dom/client'
import { act } from 'react-dom/test-utils'

// Node 25 ships a stub localStorage without methods; the assistant remembers its state in a real one.
vi.hoisted(() => {
  const data = new Map<string, string>()
  Object.defineProperty(globalThis, 'localStorage', {
    configurable: true,
    value: { getItem: (k: string) => data.get(k) ?? null, setItem: (k: string, v: string) => void data.set(k, v), removeItem: (k: string) => void data.delete(k), clear: () => data.clear() },
  })
})

import DetailedStats, { type StatData } from '../DetailedStats'
import { clearAssistantQuestion, pendingAssistantQuestion } from '@/components/assistant/open-state'
import { statsDefinition } from '@/lib/ai/explain'

;(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true
afterEach(() => { document.body.innerHTML = ''; localStorage.clear(); clearAssistantQuestion() })

const data: StatData = {
  universe: 'stocks', maxDrawdown: -0.123, winRate: 0.5, totalPortfolioValue: 10000, incomeReceived: 40,
  allocation: [], realizedPnl: 100, openPnl: -300,
  biggestWinner: { ticker: 'DUK', pnl: 250, pnl_pct: 0.1, status: 'OPEN' },
  biggestLoser: null,
  allPnLs: [], monthlyReturns: [], cumulativePnl: [],
  avgHoldingDays: 30, maxHoldingDays: 60, minHoldingDays: 2, avgWin: 200, avgLoss: -100,
  profitFactor: 2, sharpeRatio: 0.5, annualizedVol: 0.2, monthlyStdDev: null,
  winnersCount: 2, losersCount: 2, totalTrades: 4, arsExposure: 2500, usdExposure: 7500,
}

async function mount(d: StatData) {
  const el = document.createElement('div')
  document.body.appendChild(el)
  await act(async () => { createRoot(el).render(<DetailedStats data={d} assetLabel="acciones" />) })
  const ask = (label: string) => {
    act(() => el.querySelector<HTMLButtonElement>(`button[aria-label="Explicar ${label}"]`)!.click())
    return pendingAssistantQuestion()
  }
  return { el, ask }
}
const question = (label: string, shown: string, definition: string) =>
  `Explicame ${label}: ${shown}. En Warren se calcula así: ${definition.replace(/\.$/, '')}. ¿De dónde sale en mi cartera?`

describe('DetailedStats: Explicar', () => {
  it('every KPI of the tab has a button, and the risk metrics (another component) have none', async () => {
    const { el } = await mount(data)
    expect([...el.querySelectorAll('button')].map(b => b.getAttribute('aria-label'))).toEqual([
      'Explicar Resultado total', 'Explicar Tasa de acierto', 'Explicar Mejor operación (abierta o venta)', 'Explicar Peor operación (abierta o venta)',
      'Explicar Dividendos cobrados', 'Explicar Cantidad de ventas', 'Explicar Ganancia promedio', 'Explicar Pérdida promedio',
      'Explicar Factor de beneficio', 'Explicar Tenencia promedio',
    ])
  })

  it('the stocks tab: the value shown, in dollars, and the definition of that figure', async () => {
    const { ask } = await mount(data)
    expect(ask('Resultado total')).toBe(question('Resultado total', 'US$ −200,00', statsDefinition('totalResult', 'stocks')))
    expect(ask('Tasa de acierto')).toBe(question('Tasa de acierto', '50,0 %', statsDefinition('winRate', 'stocks')))
    expect(ask('Mejor operación (abierta o venta)')).toBe(question('Mejor operación (abierta o venta)', 'US$ +250,00 (+10,00 %), DUK, posición abierta', statsDefinition('bestOperation', 'stocks')))
    expect(ask('Peor operación (abierta o venta)')).toBe(question('Peor operación (abierta o venta)', '—', statsDefinition('worstOperation', 'stocks')))
    expect(ask('Dividendos cobrados')).toBe(question('Dividendos cobrados', 'US$ +40,00', statsDefinition('income', 'stocks')))
    expect(ask('Cantidad de ventas')).toBe(question('Cantidad de ventas', '4', statsDefinition('salesCount', 'stocks')))
    expect(ask('Ganancia promedio')).toBe(question('Ganancia promedio', 'US$ +200,00', statsDefinition('avgWin', 'stocks')))
    expect(ask('Pérdida promedio')).toBe(question('Pérdida promedio', 'US$ −100,00', statsDefinition('avgLoss', 'stocks')))
    expect(ask('Factor de beneficio')).toBe(question('Factor de beneficio', '2,00x', statsDefinition('profitFactor', 'stocks')))
    expect(ask('Tenencia promedio')).toBe(question('Tenencia promedio', '30 días', statsDefinition('holding', 'stocks')))
  })

  it('the ONs tab uses the definitions of ONs and names its coupons', async () => {
    const { ask } = await mount({ ...data, universe: 'ons' })
    expect(ask('Resultado total')).toBe(question('Resultado total', 'US$ −200,00', statsDefinition('totalResult', 'ons')))
    expect(ask('Cupones cobrados')).toBe(question('Cupones cobrados', 'US$ +40,00', statsDefinition('income', 'ons')))
  })

  it('a figure with nothing to measure asks about the dash, never a made-up 0', async () => {
    const { ask } = await mount({ ...data, winRate: null, avgWin: null, avgLoss: null, avgHoldingDays: null, profitFactor: null, winnersCount: 0 })
    expect(ask('Tasa de acierto')).toContain('Tasa de acierto: —.')
    expect(ask('Ganancia promedio')).toContain('Ganancia promedio: —.')
    expect(ask('Pérdida promedio')).toContain('Pérdida promedio: —.')
    expect(ask('Tenencia promedio')).toContain('Tenencia promedio: —.')
    expect(ask('Factor de beneficio')).toContain('Factor de beneficio: —.')
  })

  it('every question fits the assistant\'s box', async () => {
    const { el, ask } = await mount(data)
    for (const b of el.querySelectorAll('button')) expect(ask(b.getAttribute('aria-label')!.slice('Explicar '.length))!.length).toBeLessThanOrEqual(4000)
  })
})
