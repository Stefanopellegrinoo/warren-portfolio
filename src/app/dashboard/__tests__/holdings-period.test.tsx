// odd/tasks/ai-experience.md S14, T10a: the holdings' period control (Hoy | 1 sem | 1 mes | En el año) swaps the change
// column for the period's change and sorts by it; any period but today reads the insights once, lazily.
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

// The lists are the real ones: the test reads the order and the change they draw. Only the rest of the page is out.
for (const m of ['AdjustCashDialog', 'DistributionList', 'DailySummaryCard']) vi.doMock(`@/components/resumen/${m}`, () => ({ default: () => null }))
vi.doMock('@/components/resumen/ValueSection', () => ({ default: () => null }))
vi.mock('@/lib/resumen/currency', async (orig) => ({ ...(await orig<object>()), headline: () => ({ prefix: 'USD ' }), viewsOf: () => null }))
vi.mock('@/lib/resumen/holdings', async (orig) => {
  const real = await orig<typeof import('@/lib/resumen/holdings')>()
  // Value order is KO, GGAL, DUK: different from every period's order below.
  const r = (ticker: string, value: number, day: number) =>
    ({ ticker, name: null, kind: 'stock' as const, quantityLabel: '1', weightPct: 10, dayChangePct: day, value, pnl: 0, pnlPct: 0, href: '/', quantity: 1, price: 1, avgCost: 1, invested: 1 })
  return { ...real, buildHoldings: () => [r('DUK', 100, 0.01), r('GGAL', 300, -0.02), r('KO', 500, 0.03)], distribution: () => [] }
})

;(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true
afterEach(() => { vi.unstubAllGlobals(); forgetCached(); document.body.innerHTML = '' })

const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status })
// KO has no insight at all; GGAL has no year-to-date.
const insights = [
  { ticker: 'DUK', sector: 'Servicios públicos', change1w: 0.02, change1m: -0.15, changeYtd: 0.1 },
  { ticker: 'GGAL', sector: 'Finanzas', change1w: -0.01, change1m: 0.05, changeYtd: null },
]

async function mount(insightsAnswer: () => Promise<Response> | Response = () => json({ insights })) {
  const calls: string[] = []
  vi.stubGlobal('ResizeObserver', class { observe() {} disconnect() {} })
  vi.stubGlobal('fetch', vi.fn(async (url: string) => {
    calls.push(url)
    if (url === '/api/positions') return json({ summary: { total_market_value: 900, cash: { balance: 5 } }, positions: [], onPositions: [] })
    if (url === '/api/portfolio/insights') return insightsAnswer()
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
  const insightCalls = () => calls.filter(u => u === '/api/portfolio/insights').length
  const pick = async (label: string) => {
    const radio = [...el.querySelectorAll<HTMLLabelElement>('fieldset label')].find(l => l.textContent === label)!.querySelector('input')!
    await act(async () => { radio.click() })
    await act(async () => {})
  }
  const press = async (name: string) => {
    await act(async () => { [...el.querySelectorAll('button')].find(b => b.textContent?.startsWith(name))!.click() })
    await act(async () => {})
  }
  /** The tickers in the order the list draws them. */
  const order = () => [...el.querySelectorAll('section[aria-label] li')].map(li => li.querySelector('a')!.textContent)
  const rowText = (ticker: string) => [...el.querySelectorAll('section[aria-label] li')].find(li => li.querySelector('a')!.textContent === ticker)!.textContent!
  const sortLabels = () => [...el.querySelectorAll('[aria-label="Ordenar tenencias"] button')].map(b => b.textContent)
  return { el, pick, press, order, rowText, sortLabels, insightCalls, unmount: () => act(() => root.unmount()) }
}

describe('Resumen: the holdings period control', () => {
  it('sits in Tenencias above the list, on Hoy, and reads no insights', async () => {
    const { el, insightCalls, order, rowText, sortLabels, unmount } = await mount()
    const section = el.querySelector('section[aria-labelledby="h-tenencias"]')!
    const group = section.querySelector('fieldset')!
    expect(group.compareDocumentPosition(section.querySelector('[aria-label="Ordenar tenencias"]')!) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy()
    expect([...group.querySelectorAll('input')].find(i => i.checked)!.value).toBe('day')
    expect(order()).toEqual(['KO', 'GGAL', 'DUK'])
    expect(rowText('DUK')).toContain('+1,0 %')
    expect(sortLabels()).toContain('Hoy')
    expect(insightCalls()).toBe(0)
    await unmount()
  })

  it('no longer has the natural-language search', async () => {
    const { el, unmount } = await mount()
    expect(el.querySelector('form[role="search"]')).toBeNull()
    expect(el.querySelector('input[type="text"]')).toBeNull()
    await unmount()
  })

  it.each([
    ['1 sem', '1 sem', { DUK: '+2,0 %', GGAL: '−1,0 %' }],
    ['1 mes', '1 mes', { DUK: '−15,0 %', GGAL: '+5,0 %' }],
    ['En el año', 'en el año', { DUK: '+10,0 %', GGAL: 'Sin dato' }],
  ])('%s: the change column shows the period under its label; a row with no figure says "Sin dato"', async (option, label, expected) => {
    const { pick, rowText, sortLabels, unmount } = await mount()
    await pick(option)
    expect(sortLabels()).toContain(label)
    expect(sortLabels()).not.toContain('Hoy')
    for (const [ticker, text] of Object.entries(expected)) expect(rowText(ticker)).toContain(text)
    expect(rowText('KO')).toContain('Sin dato')
    expect(rowText('KO')).not.toContain('+3,0 %')
    await unmount()
  })

  it('Hoy again brings the day change back', async () => {
    const { pick, rowText, sortLabels, unmount } = await mount()
    await pick('1 mes')
    await pick('Hoy')
    expect(sortLabels()).toContain('Hoy')
    expect(rowText('KO')).toContain('+3,0 %')
    await unmount()
  })

  it('reads the insights once, on the first period but today, and never again', async () => {
    const { pick, insightCalls, unmount } = await mount()
    expect(insightCalls()).toBe(0)
    await pick('1 sem')
    expect(insightCalls()).toBe(1)
    await pick('1 mes')
    await pick('En el año')
    await pick('Hoy')
    await pick('1 sem')
    expect(insightCalls()).toBe(1)
    await unmount()
  })

  it('sorting by the change column orders by the period\'s change, unknown last', async () => {
    const { pick, press, order, unmount } = await mount()
    expect(order()).toEqual(['KO', 'GGAL', 'DUK'])
    await pick('1 sem')
    await press('1 sem')
    expect(order()).toEqual(['DUK', 'GGAL', 'KO'])
    await press('1 sem')
    expect(order()).toEqual(['GGAL', 'DUK', 'KO'])
    await pick('1 mes')
    await press('1 mes')
    expect(order()).toEqual(['GGAL', 'DUK', 'KO'])
    await unmount()
  })

  it('loading: a status line, no layout change, and the day change stays until the answer', async () => {
    let answer!: (r: Response) => void
    const { el, pick, rowText, sortLabels, unmount } = await mount(() => new Promise<Response>(r => { answer = r }))
    await pick('1 mes')
    expect(el.querySelector('[role="status"]')!.textContent).toContain('Cargando la variación…')
    expect(sortLabels()).toContain('Hoy')
    expect(rowText('KO')).toContain('+3,0 %')
    await act(async () => { answer(json({ insights })) })
    await act(async () => {})
    expect(el.textContent).not.toContain('Cargando la variación…')
    expect(sortLabels()).toContain('1 mes')
    expect(rowText('DUK')).toContain('−15,0 %')
    await unmount()
  })

  it('error: a quiet line with Reintentar that asks again; the day change stays meanwhile', async () => {
    const answers = [() => json({ error: 'x' }, 500), () => json({ insights })]
    const { el, pick, press, rowText, sortLabels, insightCalls, unmount } = await mount(() => answers.shift()!())
    await pick('1 sem')
    expect(el.textContent).toContain('No se pudo leer la variación.')
    expect(sortLabels()).toContain('Hoy')
    expect(rowText('KO')).toContain('+3,0 %')
    expect(insightCalls()).toBe(1)

    await press('Reintentar')
    expect(insightCalls()).toBe(2)
    expect(el.textContent).not.toContain('No se pudo leer la variación.')
    expect(sortLabels()).toContain('1 sem')
    expect(rowText('DUK')).toContain('+2,0 %')
    await unmount()
  })

  it('an answer without a list is an error, not an empty period', async () => {
    const { el, pick, unmount } = await mount(() => json({ nope: true }))
    await pick('1 sem')
    expect(el.textContent).toContain('No se pudo leer la variación.')
    await unmount()
  })
})
