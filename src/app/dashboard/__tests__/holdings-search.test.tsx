// odd/tasks/ai-experience.md S6, T8c: the natural-language search above the holdings filters the rows client-side.
import { describe, it, expect, vi, afterEach } from 'vitest'
import { createRoot } from 'react-dom/client'
import { act } from 'react-dom/test-utils'
import { forgetCached } from '@/lib/client-cache'
import type { HoldingsFilter } from '@/lib/ai/holdings-filter'

vi.hoisted(() => {
  const data = new Map<string, string>()
  Object.defineProperty(globalThis, 'localStorage', {
    configurable: true,
    value: { getItem: (k: string) => data.get(k) ?? null, setItem: (k: string, v: string) => void data.set(k, v), removeItem: (k: string) => void data.delete(k), clear: () => data.clear() },
  })
})

// The lists print what they receive, so the test sees the rows, the sort and the label the dashboard passes.
vi.doMock('@/components/resumen/HoldingsList', () => ({
  default: (p: { rows: { ticker: string; dayChangePct: number | null }[]; sort: { key: string; dir: string }; changeLabel?: string; filtered?: boolean }) =>
    <p data-testid="list" data-filtered={String(!!p.filtered)}>{p.rows.map(r => `${r.ticker}:${r.dayChangePct}`).join(' ')} | {p.sort.key} {p.sort.dir} | {p.changeLabel ?? 'sin etiqueta'}</p>,
}))
vi.doMock('@/components/resumen/HoldingsTable', () => ({
  default: (p: { rows: { ticker: string }[]; changeLabel?: string }) => <p data-testid="table">{p.rows.map(r => r.ticker).join(' ')} | {p.changeLabel ?? 'sin etiqueta'}</p>,
}))
for (const m of ['AdjustCashDialog', 'DistributionList', 'DailySummaryCard']) vi.doMock(`@/components/resumen/${m}`, () => ({ default: () => null }))
vi.doMock('@/components/resumen/ValueSection', () => ({ default: () => null }))
vi.mock('@/lib/resumen/currency', async (orig) => ({ ...(await orig<object>()), headline: () => ({ prefix: 'USD ' }), viewsOf: () => null }))
vi.mock('@/lib/resumen/holdings', async (orig) => {
  const real = await orig<typeof import('@/lib/resumen/holdings')>()
  const r = (ticker: string, kind: 'stock' | 'cedear', value: number, day: number) =>
    ({ ticker, name: null, kind, quantityLabel: '1', weightPct: 10, dayChangePct: day, value, pnl: 0, pnlPct: 0, href: '/', quantity: 1, price: 1, avgCost: 1, invested: 1 })
  return { ...real, buildHoldings: () => [r('DUK', 'stock', 500, 0.01), r('AAPL', 'cedear', 300, -0.02), r('KO', 'cedear', 100, 0.03)], distribution: () => [] }
})

;(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true
afterEach(() => { vi.unstubAllGlobals(); forgetCached(); document.body.innerHTML = '' })

const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status })
const insights = [
  { ticker: 'DUK', sector: 'Servicios públicos', change1w: 0.02, change1m: -0.15, changeYtd: 0.1 },
  { ticker: 'AAPL', sector: 'Tecnología', change1w: -0.01, change1m: 0.05, changeYtd: null },
]

async function mount(filter: HoldingsFilter | (() => HoldingsFilter), opts: { insightsFail?: boolean } = {}) {
  vi.stubGlobal('ResizeObserver', class { observe() {} disconnect() {} })
  vi.stubGlobal('fetch', vi.fn(async (url: string) => {
    if (url === '/api/positions') return json({ summary: { total_market_value: 900, cash: { balance: 5 } }, positions: [], onPositions: [] })
    if (url === '/api/ai/filter') return json({ status: 'ok', filter: typeof filter === 'function' ? filter() : filter })
    if (url === '/api/portfolio/insights') return opts.insightsFail ? json({ error: 'x' }, 500) : json(insights)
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
  const search = async (q: string) => {
    const input = el.querySelector('input')!
    act(() => {
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(input, q)
      input.dispatchEvent(new Event('input', { bubbles: true }))
    })
    await act(async () => { el.querySelector('form')!.requestSubmit() })
  }
  const text = (id: string) => el.querySelector(`[data-testid="${id}"]`)?.textContent
  return { el, search, text, unmount: () => act(() => root.unmount()) }
}

describe('Resumen: the holdings search', () => {
  it('sits in Tenencias, above the list, and starts with every row', async () => {
    const { el, text, unmount } = await mount({})
    const section = el.querySelector('section[aria-labelledby="h-tenencias"]')!
    const form = section.querySelector('form[role="search"]')!
    expect(form).toBeTruthy()
    expect(form.compareDocumentPosition(section.querySelector('[data-testid="list"]')!) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy()
    expect(text('list')).toBe('DUK:0.01 AAPL:-0.02 KO:0.03 | value desc | sin etiqueta')
    await unmount()
  })

  it('filters the rows with the filter and the insights', async () => {
    const { search, text, el, unmount } = await mount({ label: 'CEDEARs tecnológicos', kinds: ['cedear'], sectors: ['Tecnología'] })
    await search('CEDEARs tecnológicos')
    expect(text('list')).toBe('AAPL:-0.02 | value desc | sin etiqueta')
    expect(el.querySelector('form [aria-live="polite"]')!.textContent).toContain('1 posición')
    await unmount()
  })

  it('on another period, the list shows that period\'s change under its label', async () => {
    const { search, text, unmount } = await mount({ period: '1m', maxChangePct: -0.1 })
    await search('lo que cayó más de 10% este mes')
    expect(text('list')).toBe('DUK:-0.15 | value desc | 1 mes')
    await unmount()
  })

  it('the filter\'s sort becomes the list\'s sort', async () => {
    const { search, text, unmount } = await mount({ sort: { key: 'change', dir: 'asc' } })
    await search('lo que menos subió')
    expect(text('list')).toBe('AAPL:-0.02 DUK:0.01 KO:0.03 | dayChangePct asc | sin etiqueta')
    await unmount()
  })

  it('no match: the line says so and the list is not shown; clearing brings every row back', async () => {
    const { search, text, el, unmount } = await mount({ minPnlPct: 5 })
    await search('algo imposible')
    expect(el.textContent).toContain('Ninguna posición cumple ese filtro.')
    expect(text('list')).toBeUndefined()
    act(() => [...el.querySelectorAll('button')].find(b => b.textContent === 'Limpiar')!.click())
    expect(text('list')).toBe('DUK:0.01 AAPL:-0.02 KO:0.03 | value desc | sin etiqueta')
    expect(el.textContent).not.toContain('Ninguna posición cumple ese filtro.')
    await unmount()
  })

  it('when the insights fail, a filter that needs them leaves the full list and says so, never "Ninguna posición"', async () => {
    const { search, text, el, unmount } = await mount({ label: 'Tecnología', sectors: ['Tecnología'] }, { insightsFail: true })
    await search('tecnológicas')
    expect(text('list')).toBe('DUK:0.01 AAPL:-0.02 KO:0.03 | value desc | sin etiqueta')
    expect(el.textContent).toContain('No pude leer el sector o la variación de tus posiciones. Probá de nuevo.')
    expect(el.textContent).not.toContain('Ninguna posición cumple ese filtro.')
    await unmount()
  })

  it('when the insights fail, a filter that reads only the rows still applies', async () => {
    const { search, text, unmount } = await mount({ kinds: ['cedear'] }, { insightsFail: true })
    await search('CEDEARs')
    expect(text('list')).toBe('AAPL:-0.02 KO:0.03 | value desc | sin etiqueta')
    await unmount()
  })

  it('tells the list a filter is active, and only then', async () => {
    const { search, el, unmount } = await mount({ kinds: ['cedear'] })
    const filteredAttr = () => el.querySelector('[data-testid="list"]')!.getAttribute('data-filtered')
    expect(filteredAttr()).toBe('false')
    await search('CEDEARs')
    expect(filteredAttr()).toBe('true')
    act(() => [...el.querySelectorAll('button')].find(b => b.textContent === 'Limpiar')!.click())
    expect(filteredAttr()).toBe('false')
    await unmount()
  })

  it('the filter\'s sort lasts while it is active: "Limpiar", removing the sort chip, or a search without a sort bring back the earlier sort', async () => {
    let next: HoldingsFilter = { sort: { key: 'change', dir: 'asc' } }
    const { search, text, el, unmount } = await mount(() => next)
    const click = (name: string | RegExp) => act(() => [...el.querySelectorAll('button')].find(b => typeof name === 'string' ? b.textContent === name : name.test(b.getAttribute('aria-label') ?? ''))!.click())
    const sortOf = () => text('list')!.split(' | ')[1]

    await search('lo que menos subió')
    expect(sortOf()).toBe('dayChangePct asc')
    click('Limpiar')
    expect(sortOf()).toBe('value desc')

    await search('lo que menos subió')
    expect(sortOf()).toBe('dayChangePct asc')
    click(/Quitar filtro: Orden/)
    expect(sortOf()).toBe('value desc')

    await search('lo que menos subió')
    next = { kinds: ['cedear'] }
    await search('CEDEARs')
    expect(sortOf()).toBe('value desc')

    // A second search with a sort keeps the sort from before the first one, not the filter's.
    next = { sort: { key: 'weight', dir: 'desc' } }
    await search('lo más pesado')
    next = { sort: { key: 'pnlPct', dir: 'asc' } }
    await search('lo que menos ganó')
    expect(sortOf()).toBe('pnlPct asc')
    click('Limpiar')
    expect(sortOf()).toBe('value desc')
    await unmount()
  })
})
