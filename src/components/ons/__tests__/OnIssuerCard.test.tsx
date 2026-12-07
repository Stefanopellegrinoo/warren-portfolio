// odd/tasks/ai-experience.md S13, T9d: the "Emisor" card of the ON page. A mapped issuer shows "¿Está sana?" (healthAnswer) over
// the company's own page data, with a link to its ficha; an unmapped one says so, without asking anything. Every state is distinct.
import { describe, it, expect, vi, afterEach, beforeEach } from 'vitest'
import { createRoot, type Root } from 'react-dom/client'
import { act } from 'react-dom/test-utils'
import { METRICS, type MetricId } from '@/lib/fundamentals/catalog'
import { healthAnswer } from '@/lib/fundamentals/summary'
import type { AssetPage } from '@/lib/fundamentals/service'
import OnIssuerCard from '../OnIssuerCard'

;(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true

const page = (today: Partial<Record<MetricId, number>> = {}, over: Partial<AssetPage> = {}) => ({
  ticker: 'BCBA:YPFD', name: 'YPF Sociedad Anónima', exchange: 'BCBA', price: 1, currency: 'USD', supported: true, listing: null, bymaListing: true, peers: [], sources: {}, profile: null,
  metrics: Object.fromEntries(METRICS.map(d => [d.id, { id: d.id, today: { debtToEquity: 2.3, currentRatio: 1.8, fcfPerShare: -1, ...today }[d.id] ?? null, history: { quarterly: [], ttm: [], annual: [] }, since: null, asOf: '2026-06-30', source: 'tradingview' }])),
  ...over,
}) as unknown as AssetPage
const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } })
const fetchMock = vi.fn()
let roots: Root[] = []

async function mount(issuer: string | null = 'YPF S.A.') {
  const el = document.createElement('div')
  document.body.appendChild(el)
  const root = createRoot(el)
  roots.push(root)
  await act(async () => { root.render(<OnIssuerCard issuer={issuer} />) })
  return el
}
const settle = () => act(async () => {})
const text = (el: Element) => (el.textContent ?? '').replace(/\u00a0/g, ' ')
const button = (el: HTMLElement, name: string) => [...el.querySelectorAll('button')].find(b => b.textContent?.includes(name))

beforeEach(() => { fetchMock.mockReset().mockResolvedValue(json(page())); vi.stubGlobal('fetch', fetchMock) })
afterEach(() => {
  act(() => roots.forEach(r => r.unmount()))
  roots = []
  document.body.innerHTML = ''
  vi.unstubAllGlobals()
})

describe('OnIssuerCard', () => {
  it('an unmapped issuer says so and asks nothing: no request, no link, no button', async () => {
    for (const issuer of ['Emisor de Prueba S.A.', null]) {
      document.body.innerHTML = ''
      const el = await mount(issuer)
      await settle()
      expect(el.querySelector('section h3')!.textContent).toBe('Emisor')
      expect(text(el)).toContain('No tenemos los balances de este emisor.')
      expect(el.querySelector('a, button')).toBeNull()
    }
    expect(fetchMock).not.toHaveBeenCalled()
  })

  it('a mapped issuer reads its company once with GET, and while it loads shows a busy skeleton: no verdict, no link', async () => {
    let answer!: (r: Response) => void
    fetchMock.mockReturnValue(new Promise<Response>(r => { answer = r }))
    const el = await mount()
    expect(fetchMock.mock.calls.map(c => [c[0], c[1]?.method ?? 'GET'])).toEqual([['/api/asset/BCBA%3AYPFD', 'GET']])
    expect(el.querySelector('[aria-busy="true"]')).toBeTruthy()
    expect(el.querySelector('[data-tone], a, button')).toBeNull()
    expect(text(el)).not.toContain('No tenemos')
    await act(async () => { answer(json(page())) })
    expect(el.querySelector('[aria-busy="true"]')).toBeNull()
    expect(fetchMock).toHaveBeenCalledTimes(1)
  })

  it('ready: the company, the tone pill and the sentence of healthAnswer, and the link to its ficha', async () => {
    const el = await mount()
    await settle()
    const answer = healthAnswer(page())
    expect(answer.tone).toBe('bad')
    expect(el.querySelector('section h3')!.textContent).toBe('Emisor')
    expect(text(el)).toContain('YPF Sociedad Anónima')
    expect(text(el)).toContain('¿Está sana?')
    const pill = el.querySelector('[data-tone]')!
    expect(pill.getAttribute('data-tone')).toBe('bad')
    expect(pill.textContent).toBe(answer.label)
    expect(text(el)).toContain(answer.text.replace(/\u00a0/g, ' '))
    expect(text(el)).toContain('debe 2,3 veces su patrimonio')
    const link = el.querySelector('a')!
    expect(link.getAttribute('href')).toBe('/activo/BCBA%3AYPFD')
    expect(link.textContent).toBe('Ver la ficha de YPF Sociedad Anónima')
  })

  it('the tone follows the reading: a healthy company is ok; the name loses its legal form in the link', async () => {
    fetchMock.mockResolvedValue(json(page({ debtToEquity: 0.4, fcfPerShare: 3 }, { name: 'Grupo Financiero Galicia S.A.', ticker: 'BCBA:GGAL' })))
    const el = await mount('Grupo Financiero Galicia S.A.')
    await settle()
    expect(el.querySelector('[data-tone]')!.getAttribute('data-tone')).toBe('ok')
    expect(el.querySelector('a')!.textContent).toBe('Ver la ficha de Grupo Financiero Galicia')
    expect(el.querySelector('a')!.getAttribute('href')).toBe('/activo/BCBA%3AGGAL')
  })

  it('a company with no balances says so (no verdict) and still links to its ficha', async () => {
    fetchMock.mockResolvedValue(json(page({}, { metrics: null })))
    const el = await mount()
    await settle()
    expect(text(el)).toContain('Esta empresa todavía no tiene balances cargados.')
    expect(el.querySelector('[data-tone]')).toBeNull()
    expect(el.querySelector('a')!.getAttribute('href')).toBe('/activo/BCBA%3AYPFD')
  })

  it('a failed read (network, 404 or a body that is not a page) is an error with "Reintentar", which reads again', async () => {
    for (const failure of [() => Promise.reject(new Error('network')), () => Promise.resolve(json({ error: 'x' }, 404)), () => Promise.resolve(json({ nope: true }))]) {
      document.body.innerHTML = ''
      fetchMock.mockReset().mockImplementationOnce(failure).mockResolvedValueOnce(json(page()))
      const el = await mount()
      await settle()
      expect(text(el)).toContain('No pudimos cargar los balances del emisor.')
      expect(el.querySelector('[data-tone]')).toBeNull()
      expect(text(el)).not.toContain('No tenemos los balances')
      await act(async () => { button(el, 'Reintentar')!.click() })
      await settle()
      expect(fetchMock).toHaveBeenCalledTimes(2)
      expect(el.querySelector('[data-tone]')).toBeTruthy()
      expect(button(el, 'Reintentar')).toBeUndefined()
    }
  })

  it('reads again when the ON changes to another issuer, and never keeps the previous company', async () => {
    const el = document.createElement('div')
    document.body.appendChild(el)
    const root = createRoot(el)
    roots.push(root)
    await act(async () => { root.render(<OnIssuerCard issuer="YPF S.A." />) })
    await settle()
    fetchMock.mockResolvedValue(json(page({}, { name: 'Pampa Energía S.A.', ticker: 'BCBA:PAMP' })))
    await act(async () => { root.render(<OnIssuerCard issuer="Pampa Energía S.A." />) })
    await settle()
    expect(fetchMock.mock.calls.map(c => c[0])).toEqual(['/api/asset/BCBA%3AYPFD', '/api/asset/BCBA%3APAMP'])
    expect(text(el)).toContain('Pampa Energía')
    expect(text(el)).not.toContain('YPF')
    await act(async () => { root.render(<OnIssuerCard issuer="Emisor de Prueba S.A." />) })
    expect(text(el)).toContain('No tenemos los balances de este emisor.')
  })

  it('while the next company loads, the previous one is gone at once (no old name under the new ON)', async () => {
    const el = document.createElement('div')
    document.body.appendChild(el)
    const root = createRoot(el)
    roots.push(root)
    await act(async () => { root.render(<OnIssuerCard issuer="YPF S.A." />) })
    await settle()
    expect(text(el)).toContain('YPF')
    fetchMock.mockReturnValue(new Promise<Response>(() => {}))
    await act(async () => { root.render(<OnIssuerCard issuer="Pampa Energía S.A." />) })
    expect(text(el)).not.toContain('YPF')
    expect(el.querySelector('[aria-busy="true"]')).toBeTruthy()
    expect(el.querySelector('a')).toBeNull()
  })

  it('same look as the Resumen cards: surface tokens, real link and button with a visible focus ring, 44 px under 820 px, nothing fixed-width', async () => {
    const el = await mount()
    await settle()
    const section = el.querySelector('section')!
    expect(section.getAttribute('aria-labelledby')).toBe(section.querySelector('h3')!.id)
    expect(section.className).toMatch(/rounded-lg border border-line bg-surface p-4/)
    expect(section.className).toContain('min-w-0')
    const link = el.querySelector('a')!
    expect(link.className).toContain('focus-visible:outline-ring')
    expect(link.className).toContain('max-[819px]:min-h-11')
    fetchMock.mockReset().mockRejectedValue(new Error('network'))
    document.body.innerHTML = ''
    const failed = await mount()
    await settle()
    const retry = button(failed, 'Reintentar')!
    expect(retry.getAttribute('type')).toBe('button')
    expect(retry.className).toContain('focus-visible:outline-ring')
    expect(retry.className).toContain('max-[819px]:min-h-11')
    for (const html of [el.innerHTML, failed.innerHTML]) expect(html).not.toMatch(/\bw-\[\d+px\]|min-w-\[\d+px\]|style=/)
  })
})
