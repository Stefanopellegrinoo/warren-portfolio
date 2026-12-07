// odd/tasks/ai-experience.md S4, T7: the daily summary card sits on Resumen right after the value section and asks
// for the summary once per page load.
import { describe, it, expect, vi, afterEach } from 'vitest'
import { createRoot } from 'react-dom/client'
import { act } from 'react-dom/test-utils'
import { forgetCached } from '@/lib/client-cache'

vi.hoisted(() => {
  const data = new Map<string, string>()
  Object.defineProperty(globalThis, 'localStorage', {
    configurable: true,
    value: { getItem: (k: string) => data.get(k) ?? null, setItem: (k: string, v: string) => void data.set(k, v), removeItem: (k: string) => void data.delete(k), clear: () => data.clear() },
  })
})

for (const m of ['HoldingsList', 'HoldingsTable', 'AdjustCashDialog', 'DistributionList']) {
  vi.doMock(`@/components/resumen/${m}`, () => ({ default: () => null }))
}
vi.doMock('@/components/resumen/ValueSection', () => ({ default: () => <p data-testid="value">valor de la cartera</p> }))
vi.mock('@/lib/resumen/currency', async (orig) => ({ ...(await orig<object>()), headline: () => ({ prefix: 'USD ' }), viewsOf: () => null }))
vi.mock('@/lib/resumen/holdings', async (orig) => ({ ...(await orig<object>()), buildHoldings: () => [], distribution: () => [] }))

;(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true
afterEach(() => { vi.unstubAllGlobals(); forgetCached(); document.body.innerHTML = '' })

const json = (body: unknown) => new Response(JSON.stringify(body))

async function mount(portfolio: unknown) {
  const urls: string[] = []
  vi.stubGlobal('ResizeObserver', class { observe() {} disconnect() {} })
  vi.stubGlobal('fetch', vi.fn(async (url: string) => {
    urls.push(url)
    if (url === '/api/positions') return json(portfolio)
    if (url === '/api/ai/summary') return json({ status: 'ready', summary: { day: '2026-12-07', text: '- Todo tranquilo.', provider: 'opencode-go', model: 'kimi-k3', createdAt: '2026-12-07T15:00:00.000Z' } })
    if (url.startsWith('/api/portfolio-history')) return json({ data: [] })
    if (url.startsWith('/api/cash/movements')) return json({ data: [], pagination: { total: 0 } })
    return json([])
  }))
  const { default: DashboardPage } = await import('../page')
  const el = document.createElement('div')
  document.body.appendChild(el)
  const root = createRoot(el)
  await act(async () => { root.render(<DashboardPage />) })
  await act(async () => {})
  return { el, urls, unmount: () => act(() => root.unmount()) }
}

describe('Resumen: the daily summary card', () => {
  it('comes right after the value section, and asks for the summary once', async () => {
    const { el, urls, unmount } = await mount({ summary: { total_market_value: 100, cash: { balance: 5 } } })
    const value = el.querySelector('[data-testid="value"]')!
    const card = el.querySelector('section[aria-labelledby="h-resumen-dia"]')!
    expect(card).toBeTruthy()
    expect(value.compareDocumentPosition(card) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy()
    expect(value.nextElementSibling).toBe(card)
    expect(card.textContent).toContain('Todo tranquilo.')
    expect(urls.filter(u => u === '/api/ai/summary')).toHaveLength(1)
    await unmount()
  })

  it('does not ask while there is nothing to summarize (no portfolio loaded, or an empty account)', async () => {
    const { el, urls, unmount } = await mount({ summary: { total_market_value: 0, cash: { balance: 0 } }, positions: [], onPositions: [] })
    expect(el.querySelector('section[aria-labelledby="h-resumen-dia"]')).toBeNull()
    expect(urls).not.toContain('/api/ai/summary')
    await unmount()
  })
})
