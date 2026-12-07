// odd/tasks/ai-experience.md T6 (S3): the desktop chart header asks the assistant about the chart's symbol.
import { describe, it, expect, vi, afterEach, beforeEach } from 'vitest'
import { createRoot } from 'react-dom/client'
import { act } from 'react-dom/test-utils'

// Node 25 ships a stub localStorage without methods; the chart store and the assistant persist into a real one.
vi.hoisted(() => {
  const data = new Map<string, string>()
  Object.defineProperty(globalThis, 'localStorage', {
    configurable: true,
    value: { getItem: (k: string) => data.get(k) ?? null, setItem: (k: string, v: string) => void data.set(k, v), removeItem: (k: string) => void data.delete(k), clear: () => data.clear() },
  })
})

// The chart's own controls have their tests; here only the header's own buttons matter.
vi.mock('@/components/trading/chart/SymbolSelector', () => ({ SymbolSelector: () => <button type="button">Símbolo</button> }))
vi.mock('@/components/trading/chart/TimeframeSelector', () => ({ TimeframeSelector: () => <div /> }))
vi.mock('@/components/trading/chart/IndicatorMenu', () => ({ IndicatorMenu: () => <div /> }))
vi.mock('@/components/shell/AppShell', () => ({ useShellMenu: () => ({ open: false, openMenu: () => {} }) }))
import { Header } from '../Header'
import { clearAssistantQuestion, pendingAssistantQuestion } from '@/components/assistant/open-state'
import { PORTFOLIO_SYMBOL, useChartStore } from '@/lib/store/chart-store'

;(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true
beforeEach(() => { useChartStore.setState({ symbol: 'BCBA:GGAL', activeWatchlistId: null }) })
afterEach(() => { document.body.innerHTML = ''; localStorage.clear(); clearAssistantQuestion() })

async function mount() {
  const el = document.createElement('div')
  document.body.appendChild(el)
  await act(async () => { createRoot(el).render(<Header view="chart" onViewChange={() => {}} quote={null} />) })
  return [...el.querySelectorAll('button')].find(b => b.textContent === 'Preguntar a Warren') ?? null
}

describe('Header: ask the assistant', () => {
  it("asks how the chart's symbol is doing in the portfolio", async () => {
    const ask = (await mount())!
    expect(ask).toBeTruthy()
    // The phone has its own entry in the bottom bar.
    expect(ask.parentElement!.className).toContain('max-[819px]:hidden')
    await act(async () => { ask.click() })
    expect(pendingAssistantQuestion()).toBe('¿Cómo viene GGAL en mi cartera?')
  })

  it('is hidden for the portfolio symbol, which is not a ticker', async () => {
    useChartStore.setState({ symbol: PORTFOLIO_SYMBOL })
    expect(await mount()).toBeNull()
  })

  it("still shows the watchlist star for the symbol, as before", async () => {
    await mount()
    expect(document.querySelector('button[aria-label="Agregar BCBA:GGAL a la lista"]')).not.toBeNull()
  })
})
