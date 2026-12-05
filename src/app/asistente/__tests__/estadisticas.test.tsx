// odd/tasks/ai-experience.md S8 (T4b): the "Estadísticas" tab of /asistente: the user's own token usage.
import { describe, it, expect, vi, afterEach } from 'vitest'
import { createRoot } from 'react-dom/client'
import { act } from 'react-dom/test-utils'

const nav = vi.hoisted(() => ({ query: new URLSearchParams(), replace: vi.fn() }))
vi.mock('next/navigation', () => ({
  usePathname: () => '/asistente',
  useSearchParams: () => nav.query,
  useRouter: () => ({ push: vi.fn(), replace: nav.replace, refresh: vi.fn() }),
}))
vi.mock('sonner', () => ({ toast: { success: vi.fn(), error: vi.fn() } }))
// recharts has its own lazy-load tests; here the chart only has to receive the 30 days, stacked data included.
vi.mock('../UsageBars', () => ({
  default: ({ data }: { data: { label: string; inputTokens: number; outputTokens: number }[] }) => (
    <div data-testid="bars" data-days={data.length} data-first={data[0].label} data-last={data[data.length - 1].label} />
  ),
}))
import AssistantSettingsPage from '../page'

;(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true
afterEach(() => { vi.unstubAllGlobals(); document.body.innerHTML = ''; nav.query = new URLSearchParams(); nav.replace.mockReset() })

const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status })
const flush = () => act(async () => { await new Promise(r => setTimeout(r, 0)) })
const settings = { providers: [{ id: 'anthropic', label: 'Claude (Anthropic)' }], settings: null }

const days = Array.from({ length: 30 }, (_, i) => ({
  date: new Date(Date.UTC(2026, 10, 6 + i)).toISOString().slice(0, 10), // 2026-11-06 .. 2026-12-05
  calls: i === 29 ? 3 : 0, inputTokens: i === 29 ? 1234567 : 0, outputTokens: i === 29 ? 9876 : 0,
}))
const usage = {
  totals: { questions: 12, calls: 31, inputTokens: 1234567, outputTokens: 9876 },
  byDay: days,
  byModel: [
    { provider: 'anthropic', model: 'claude-x', calls: 20, inputTokens: 1000000, outputTokens: 7000 },
    { provider: 'opencode-go', model: 'glm-5', calls: 11, inputTokens: 234567, outputTokens: 2876 },
  ],
}

type Handler = (url: string) => Response | Promise<Response>
async function mount(usageHandler: Handler) {
  const urls: string[] = []
  vi.stubGlobal('fetch', vi.fn(async (url: string) => {
    urls.push(url)
    if (url === '/api/ai/settings') return json(settings)
    if (url === '/api/ai/usage') return usageHandler(url)
    throw new Error(`unexpected fetch ${url}`)
  }))
  const el = document.createElement('div')
  document.body.appendChild(el)
  const root = createRoot(el)
  await act(async () => { root.render(<AssistantSettingsPage />) })
  await flush()
  const tab = (name: string) => [...el.querySelectorAll<HTMLElement>('[role="tab"]')].find(t => t.textContent === name)!
  const usageCalls = () => urls.filter(u => u === '/api/ai/usage').length
  const panel = () => el.querySelector<HTMLElement>('[role="tabpanel"]:not([hidden])')!
  return { el, tab, usageCalls, panel }
}

describe('Asistente IA tabs', () => {
  it('shows two accessible tabs, Configuración selected, and does not fetch usage', async () => {
    const { el, tab, usageCalls, panel } = await mount(() => json(usage))
    expect(el.querySelector('[role="tablist"]')).not.toBeNull()
    expect([...el.querySelectorAll('[role="tab"]')].map(t => t.textContent)).toEqual(['Configuración', 'Estadísticas'])
    expect(tab('Configuración').getAttribute('aria-selected')).toBe('true')
    expect(tab('Estadísticas').getAttribute('aria-selected')).toBe('false')
    expect(panel().getAttribute('aria-labelledby')).toBe(tab('Configuración').id)
    expect(el.querySelector('#ai-step-provider')).not.toBeNull()
    expect(usageCalls()).toBe(0)
  })

  it('?tab=estadisticas opens the stats tab and fetches usage', async () => {
    nav.query = new URLSearchParams('tab=estadisticas')
    const { tab, usageCalls, panel } = await mount(() => json(usage))
    expect(tab('Estadísticas').getAttribute('aria-selected')).toBe('true')
    expect(panel().getAttribute('aria-labelledby')).toBe(tab('Estadísticas').id)
    expect(usageCalls()).toBe(1)
  })

  it('switching tabs replaces the URL (no history entry), fetches usage on first show, and keeps the form state', async () => {
    const { el, tab, usageCalls } = await mount(() => json(usage))
    await act(async () => { tab('Estadísticas').click() }); await flush()
    expect(nav.replace).toHaveBeenLastCalledWith('/asistente?tab=estadisticas', { scroll: false })
    expect(tab('Estadísticas').getAttribute('aria-selected')).toBe('true')
    expect(usageCalls()).toBe(1)

    await act(async () => { tab('Configuración').click() }); await flush()
    expect(nav.replace).toHaveBeenLastCalledWith('/asistente', { scroll: false })
    expect(tab('Configuración').getAttribute('aria-selected')).toBe('true')
    expect(el.querySelector('#ai-step-provider')).not.toBeNull()
  })

  it('keeps unsaved Configuración edits when going to Estadísticas and back', async () => {
    const { el, tab } = await mount(() => json(usage))
    const input = el.querySelector<HTMLInputElement>('#ai-model')!
    await act(async () => {
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(input, 'mi-modelo')
      input.dispatchEvent(new Event('input', { bubbles: true }))
    })
    await act(async () => { tab('Estadísticas').click() }); await flush()
    await act(async () => { tab('Configuración').click() }); await flush()
    expect(el.querySelector<HTMLInputElement>('#ai-model')!.value).toBe('mi-modelo')
  })
})

describe('Estadísticas', () => {
  const open = () => { nav.query = new URLSearchParams('tab=estadisticas') }

  it('shows a loading skeleton while the usage loads', async () => {
    open()
    const { el } = await mount(() => new Promise<Response>(() => {}))
    expect(el.querySelector('[role="status"][aria-label="Cargando estadísticas"]')).not.toBeNull()
  })

  it('shows the error with Reintentar, and a retry fetches again', async () => {
    open()
    let n = 0
    const { el, usageCalls } = await mount(() => (++n === 1 ? json({ error: 'Falló la consulta' }, 500) : json(usage)))
    expect(el.querySelector('[role="alert"]')!.textContent).toContain('Falló la consulta')
    const retry = [...el.querySelectorAll('button')].find(b => b.textContent === 'Reintentar')!
    await act(async () => { retry.click() }); await flush()
    expect(usageCalls()).toBe(2)
    expect(el.querySelector('[role="alert"]')).toBeNull()
    expect(el.textContent).toContain('Preguntas')
  })

  it('shows the not-configured message on 503', async () => {
    open()
    const { el } = await mount(() => json({ error: 'x' }, 503))
    expect(el.querySelector('[role="alert"]')!.textContent).toContain('El asistente no está configurado en este servidor.')
  })

  it('shows the empty state when there were no calls, with no tiles or chart', async () => {
    open()
    const empty = { totals: { questions: 0, calls: 0, inputTokens: 0, outputTokens: 0 }, byDay: days.map(d => ({ ...d, calls: 0, inputTokens: 0, outputTokens: 0 })), byModel: [] }
    const { el } = await mount(() => json(empty))
    expect(el.textContent).toContain('Todavía no usaste el asistente.')
    expect(el.querySelector('[data-testid="bars"]')).toBeNull()
    expect(el.querySelector('table')).toBeNull()
  })

  it('shows four tiles with es-AR thousands, the classifier hint, the chart, the by-model table and the note', async () => {
    open()
    const { el, panel } = await mount(() => json(usage))
    const tiles = Object.fromEntries([...panel().querySelectorAll('dl dt')].map(dt => [dt.textContent, dt.nextElementSibling!.textContent]))
    expect(tiles).toEqual({ 'Preguntas': '12', 'Llamadas al modelo': '31', 'Tokens de entrada': '1.234.567', 'Tokens de salida': '9.876' })
    expect(el.textContent).toContain('incluye la clasificación de cada pregunta')

    await vi.waitFor(() => expect(el.querySelector('[data-testid="bars"]')).not.toBeNull()) // lazy chunk
    const b = el.querySelector('[data-testid="bars"]')!
    expect(b.getAttribute('data-days')).toBe('30')
    expect(b.getAttribute('data-first')).toBe('06/11')
    expect(b.getAttribute('data-last')).toBe('05/12')

    const rows = [...el.querySelectorAll('tbody tr')].map(tr => [...tr.children].map(c => c.textContent))
    expect(rows).toEqual([
      ['anthropic', 'claude-x', '20', '1.000.000', '7.000'],
      ['opencode-go', 'glm-5', '11', '234.567', '2.876'],
    ])
    const heads = [...el.querySelectorAll('thead th')]
    expect(heads.map(h => h.textContent)).toEqual(['Proveedor', 'Modelo', 'Llamadas', 'Entrada', 'Salida'])
    expect(heads.slice(2).every(h => h.classList.contains('text-right'))).toBe(true)
    expect([...el.querySelectorAll('tbody tr:first-child td')].slice(2).every(c => c.classList.contains('text-right') && c.classList.contains('tabular-nums'))).toBe(true)
    expect(el.querySelector('[role="region"][tabindex="0"]')).not.toBeNull() // the table scrolls on a phone, reachable by keyboard

    expect(el.textContent).toContain('Los tokens los informa tu proveedor. No mostramos costo en dinero: depende de tu plan.')
  })
})
