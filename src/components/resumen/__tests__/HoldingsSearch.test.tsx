// odd/tasks/ai-experience.md S6, T8c: the natural-language search box above "Tenencias".
import { describe, it, expect, vi, afterEach } from 'vitest'
import { createRoot, type Root } from 'react-dom/client'
import { act } from 'react-dom/test-utils'
import HoldingsSearch from '../HoldingsSearch'
import type { HoldingsFilter, PositionInsight } from '@/lib/ai/holdings-filter'

;(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true

const PLACEHOLDER = 'Buscá en tus posiciones: «CEDEARs tecnológicos», «lo que cayó más de 10% este mes»'
const insights: PositionInsight[] = [{ ticker: 'AAPL', sector: 'Tecnología', change1w: 0.01, change1m: -0.02, changeYtd: null }]
const filter: HoldingsFilter = { label: 'CEDEARs tecnológicos', kinds: ['cedear'], sectors: ['Tecnología'] }
const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status })

let root: Root | null = null
afterEach(() => { act(() => root?.unmount()); root = null; vi.unstubAllGlobals(); document.body.innerHTML = '' })

type Call = { url: string; init?: RequestInit }
function setup(handlers: { filter?: () => Promise<Response> | Response; insights?: () => Promise<Response> | Response } = {}, matchCount?: number) {
  const calls: Call[] = []
  vi.stubGlobal('fetch', vi.fn(async (url: string, init?: RequestInit) => {
    calls.push({ url, init })
    if (url === '/api/portfolio/insights') return (handlers.insights ?? (() => json(insights)))()
    if (url === '/api/ai/filter') return (handlers.filter ?? (() => json({ status: 'ok', filter })))()
    return json({}, 404)
  }))
  const onChange = vi.fn()
  const el = document.createElement('div')
  document.body.appendChild(el)
  root = createRoot(el)
  const render = (count = matchCount) => act(() => root!.render(<HoldingsSearch onChange={onChange} matchCount={count} />))
  render()
  const input = () => el.querySelector('input') as HTMLInputElement
  const type = (v: string) => act(() => {
    const set = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!
    set.call(input(), v)
    input().dispatchEvent(new Event('input', { bubbles: true }))
  })
  const submit = async () => { await act(async () => { el.querySelector('form')!.requestSubmit() }) }
  const button = (text: string | RegExp) => [...el.querySelectorAll('button')].find(b => { const name = b.getAttribute('aria-label') ?? b.textContent ?? ''; return typeof text === 'string' ? name === text : text.test(name) }) as HTMLButtonElement | undefined
  const status = () => el.querySelector('[aria-live="polite"]')!
  return { el, calls, onChange, input, type, submit, button, status, render }
}

describe('HoldingsSearch', () => {
  it('idle: a labelled search form with the design placeholder, no request and no status text yet', () => {
    const t = setup()
    const form = t.el.querySelector('form')!
    expect(form.getAttribute('role')).toBe('search')
    expect(t.input().placeholder).toBe(PLACEHOLDER)
    expect(t.input().maxLength).toBe(300)
    expect(t.el.querySelector(`label[for="${t.input().id}"]`)?.textContent).toBe('Buscar en tus posiciones')
    expect(t.button('Buscar')!.type).toBe('submit')
    expect(t.status().textContent).toBe('')
    expect(t.calls).toEqual([])
  })

  it('idle: the examples show below the box (phone placeholders are cut off), and leave once a search starts', async () => {
    const t = setup()
    const hint = () => [...t.el.querySelectorAll('p')].find(p => p.textContent?.includes('Probá «CEDEARs tecnológicos»'))
    expect(hint()).toBeDefined()
    expect(hint()!.className).toContain('min-[820px]:hidden')
    t.type('CEDEARs tecnológicos')
    await t.submit()
    expect(hint()).toBeUndefined()
  })

  it('does not send an empty query', async () => {
    const t = setup()
    expect(t.button('Buscar')!.disabled).toBe(true)
    t.type('   ')
    await t.submit()
    expect(t.calls).toEqual([])
  })

  it('sending: spinner and text in the polite status line, then the result as chips', async () => {
    let finish!: (r: Response) => void
    const t = setup({ filter: () => new Promise<Response>(r => { finish = r }) })
    t.type('  CEDEARs tecnológicos  ')
    await t.submit()
    expect(t.status().textContent).toContain('Buscando en tus posiciones…')
    expect(t.status().querySelector('svg.animate-spin')).not.toBeNull()
    expect(t.button(/Buscando/)!.disabled).toBe(true)
    await act(async () => { finish(json({ status: 'ok', filter })) })
    const post = t.calls.find(c => c.url === '/api/ai/filter')!
    expect(post.init?.method).toBe('POST')
    expect(JSON.parse(post.init!.body as string)).toEqual({ query: 'CEDEARs tecnológicos' })
    expect(t.status().querySelector('svg.animate-spin')).toBeNull()
    expect(t.status().textContent).toContain('CEDEARs tecnológicos') // the label
    expect(t.button('Quitar filtro: CEDEARs')).toBeDefined()
    expect(t.button('Quitar filtro: Tecnología')).toBeDefined()
    expect(t.button('Limpiar')).toBeDefined()
    expect(t.onChange).toHaveBeenLastCalledWith({ filter, insights })
  })

  it('loads the insights once, on first use, however many searches follow', async () => {
    const t = setup()
    expect(t.calls).toEqual([])
    t.type('uno'); await t.submit()
    t.type('dos'); await t.submit()
    expect(t.calls.filter(c => c.url === '/api/portfolio/insights')).toHaveLength(1)
    expect(t.calls.filter(c => c.url === '/api/ai/filter')).toHaveLength(2)
  })

  it('accepts the insights as { insights: [...] } too', async () => {
    const wrapped = setup({ insights: () => json({ insights }) })
    wrapped.type('x'); await wrapped.submit()
    expect(wrapped.onChange).toHaveBeenLastCalledWith({ filter, insights })
  })

  it('when the insights fail, a filter that needs them is not applied: a quiet error line, no chips, the full list stays', async () => {
    for (const needing of [{ label: 'L', sectors: ['Tecnología'] }, { label: 'L', period: '1m', maxChangePct: -0.1 }, { period: '1w', sort: { key: 'change', dir: 'asc' } }] as HoldingsFilter[]) {
      const broken = setup({ insights: () => json({ error: 'x' }, 500), filter: () => json({ status: 'ok', filter: needing }) }, 0)
      broken.type('x'); await broken.submit()
      expect(broken.onChange).toHaveBeenLastCalledWith(null)
      expect(broken.status().textContent).toBe('No pude leer el sector o la variación de tus posiciones. Probá de nuevo.')
      expect(broken.el.querySelector('[aria-label="Filtro aplicado"]')).toBeNull()
      expect(broken.status().textContent).not.toContain('Ninguna posición cumple ese filtro.')
      act(() => root?.unmount()); document.body.innerHTML = ''
    }
  })

  it('when the insights fail, a filter that reads only the rows still applies', async () => {
    const rowsOnly: HoldingsFilter = { label: 'L', kinds: ['cedear'], minPnlPct: 0.1, period: 'day', maxChangePct: 0.5 }
    const broken = setup({ insights: () => json({ error: 'x' }, 500), filter: () => json({ status: 'ok', filter: rowsOnly }) })
    broken.type('x'); await broken.submit()
    expect(broken.onChange).toHaveBeenLastCalledWith({ filter: rowsOnly, insights: [] })
    expect(broken.status().textContent).not.toContain('No pude leer')
  })

  it('removing a chip drops that criterion; removing the last one clears the search', async () => {
    const t = setup({ filter: () => json({ status: 'ok', filter: { label: 'L', kinds: ['stock'], minPnlPct: 0.1 } }) })
    t.type('x'); await t.submit()
    act(() => t.button('Quitar filtro: Acciones')!.click())
    expect(t.onChange).toHaveBeenLastCalledWith({ filter: { label: 'L', minPnlPct: 0.1 }, insights })
    expect(t.button('Quitar filtro: Acciones')).toBeUndefined()
    act(() => t.button('Quitar filtro: Resultado: más de 10 %')!.click())
    expect(t.onChange).toHaveBeenLastCalledWith(null)
    expect(t.button('Limpiar')).toBeUndefined()
  })

  it('"Limpiar" clears the filter and the chips', async () => {
    const t = setup()
    t.type('x'); await t.submit()
    act(() => t.button('Limpiar')!.click())
    expect(t.onChange).toHaveBeenLastCalledWith(null)
    expect(t.button('Limpiar')).toBeUndefined()
    expect(t.status().textContent).toBe('')
  })

  it('shows the result count and, when nothing matches, "Ninguna posición cumple ese filtro."', async () => {
    const t = setup(undefined, 3)
    t.type('x'); await t.submit()
    expect(t.status().textContent).toContain('3 posiciones')
    t.render(1)
    expect(t.status().textContent).toContain('1 posición')
    expect(t.status().textContent).not.toContain('1 posiciones')
    t.render(0)
    expect(t.status().textContent).toContain('Ninguna posición cumple ese filtro.')
  })

  it('a refusal shows the server message quietly and applies no filter', async () => {
    const t = setup({ filter: () => json({ status: 'refused', message: 'Solo puedo ayudarte con tu cartera.' }) })
    t.type('x'); await t.submit()
    expect(t.status().textContent).toContain('Solo puedo ayudarte con tu cartera.')
    expect(t.button('Limpiar')).toBeUndefined()
    expect(t.onChange).toHaveBeenLastCalledWith(null)
  })

  it('an error shows its message; the HTTP failures show the route message, with a way to set the assistant up on 409', async () => {
    const e = setup({ filter: () => json({ status: 'error', message: 'No pude armar ese filtro. Probá de otra forma.' }) })
    e.type('x'); await e.submit()
    expect(e.status().textContent).toContain('No pude armar ese filtro. Probá de otra forma.')
    act(() => root?.unmount()); document.body.innerHTML = ''
    const limited = setup({ filter: () => json({ error: 'Esperá un momento.' }, 429) })
    limited.type('x'); await limited.submit()
    expect(limited.status().textContent).toContain('Esperá un momento.')
    expect(limited.el.querySelector('a')).toBeNull()
    act(() => root?.unmount()); document.body.innerHTML = ''
    const notSetUp = setup({ filter: () => json({ error: 'Configurá tu proveedor y API key.' }, 409) })
    notSetUp.type('x'); await notSetUp.submit()
    expect(notSetUp.status().textContent).toContain('Configurá tu proveedor y API key.')
    expect(notSetUp.el.querySelector('a')!.getAttribute('href')).toBe('/asistente')
    act(() => root?.unmount()); document.body.innerHTML = ''
    const down = setup({ filter: () => { throw new Error('offline') } })
    down.type('x'); await down.submit()
    expect(down.status().textContent).toContain('No pude armar ese filtro. Probá de otra forma.')
    expect(down.button('Buscar')!.disabled).toBe(false)
  })

  it('a new search replaces the previous result', async () => {
    const t = setup()
    t.type('x'); await t.submit()
    expect(t.button('Limpiar')).toBeDefined()
    await act(async () => { t.onChange.mockClear() })
    t.type('y')
    await t.submit()
    expect(t.onChange).toHaveBeenCalledWith({ filter, insights })
  })
})
