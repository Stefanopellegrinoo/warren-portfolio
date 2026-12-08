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
  default: ({ data, metric }: { data: { label: string; listCostUsd: number }[]; metric: string }) => (
    <div data-testid="bars" data-metric={metric} data-days={data.length} data-first={data[0].label} data-last={data[data.length - 1].label} data-last-cost={data[data.length - 1].listCostUsd} />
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
  calls: i === 29 ? 3 : 0, inputTokens: i === 29 ? 1234567 : 0, outputTokens: i === 29 ? 9876 : 0, listCostUsd: i === 29 ? 12.3456 : 0,
}))
// S9 (T5b): list-price spend, what was charged, and per-model amounts (null = the model has no price).
const usage = {
  totals: { questions: 12, calls: 31, inputTokens: 1234567, outputTokens: 9876, costUsd: 0.5, listCostUsd: 12.3456, estimated: true },
  byDay: days,
  byModel: [
    { provider: 'anthropic', model: 'claude-x', calls: 20, inputTokens: 1000000, outputTokens: 7000, costUsd: 3.5, listCostUsd: 3.5, estimated: true },
    { provider: 'opencode-go', model: 'glm-5', calls: 11, inputTokens: 234567, outputTokens: 2876, costUsd: 0, listCostUsd: 8.8456, estimated: false },
    { provider: 'opencode-go', model: 'raro', calls: 1, inputTokens: 10, outputTokens: 5, costUsd: null, listCostUsd: null, estimated: false },
  ],
}
const meters = [
  { window: 'rolling', percent: 42.4, status: 'ok', resetsAt: '2026-12-08T00:00:00.000Z' },
  { window: 'weekly', percent: 100, status: 'rate-limited', resetsAt: '2026-12-10T15:30:00.000Z' },
  { window: 'monthly', percent: 7, status: 'ok', resetsAt: '2027-01-01T03:00:00.000Z' },
]

type Handler = (url: string) => Response | Promise<Response>
const noPlan: Handler = () => json({ provider: 'anthropic', meters: null })
async function mount(usageHandler: Handler, planHandler: Handler = noPlan) {
  const urls: string[] = []
  vi.stubGlobal('fetch', vi.fn(async (url: string) => {
    urls.push(url)
    if (url === '/api/ai/settings') return json(settings)
    if (url === '/api/ai/usage') return usageHandler(url)
    if (url === '/api/ai/plan') return planHandler(url)
    throw new Error(`unexpected fetch ${url}`)
  }))
  const el = document.createElement('div')
  document.body.appendChild(el)
  const root = createRoot(el)
  await act(async () => { root.render(<AssistantSettingsPage />) })
  await flush()
  const tab = (name: string) => [...el.querySelectorAll<HTMLElement>('[role="tab"]')].find(t => t.textContent === name)!
  const usageCalls = () => urls.filter(u => u === '/api/ai/usage').length
  const planCalls = () => urls.filter(u => u === '/api/ai/plan').length
  const panel = () => el.querySelector<HTMLElement>('[role="tabpanel"]:not([hidden])')!
  return { el, tab, usageCalls, planCalls, panel }
}

describe('Asistente IA tabs', () => {
  it('shows three accessible tabs, Configuración selected, and does not fetch usage', async () => {
    const { el, tab, usageCalls, panel } = await mount(() => json(usage))
    expect(el.querySelector('[role="tablist"]')).not.toBeNull()
    expect([...el.querySelectorAll('[role="tab"]')].map(t => t.textContent)).toEqual(['Configuración', 'Perfil', 'Estadísticas'])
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
    const empty = { totals: { questions: 0, calls: 0, inputTokens: 0, outputTokens: 0, costUsd: 0, listCostUsd: 0, estimated: false }, byDay: days.map(d => ({ ...d, calls: 0, inputTokens: 0, outputTokens: 0, listCostUsd: 0 })), byModel: [] }
    const { el } = await mount(() => json(empty))
    expect(el.textContent).toContain('Todavía no usaste el asistente.')
    expect(el.querySelector('[data-testid="bars"]')).toBeNull()
    expect(el.querySelector('table')).toBeNull()
  })

  it('shows four tiles with es-AR thousands, the classifier hint, the chart, the by-model table and the note', async () => {
    open()
    const { el, panel } = await mount(() => json(usage))
    const tiles = Object.fromEntries([...panel().querySelectorAll('dl dt')].map(dt => [dt.textContent, dt.nextElementSibling!.textContent]))
    expect(Object.keys(tiles)).toEqual(['Gasto', 'Preguntas', 'Llamadas al modelo', 'Tokens de entrada', 'Tokens de salida'])
    expect({ ...tiles, Gasto: undefined }).toEqual({ Gasto: undefined, 'Preguntas': '12', 'Llamadas al modelo': '31', 'Tokens de entrada': '1.234.567', 'Tokens de salida': '9.876' })
    expect(el.textContent).toContain('incluye la clasificación de cada pregunta')

    await vi.waitFor(() => expect(el.querySelector('[data-testid="bars"]')).not.toBeNull()) // lazy chunk
    const b = el.querySelector('[data-testid="bars"]')!
    expect(b.getAttribute('data-days')).toBe('30')
    expect(b.getAttribute('data-first')).toBe('06/11')
    expect(b.getAttribute('data-last')).toBe('05/12')

    const rows = [...el.querySelectorAll('tbody tr')].map(tr => [...tr.children].map(c => c.textContent))
    expect(rows).toEqual([
      ['anthropic', 'claude-x', '20', '1.000.000', '7.000', 'USD 3,50 estimado'],
      ['opencode-go', 'glm-5', '11', '234.567', '2.876', 'USD 8,85'],
      ['opencode-go', 'raro', '1', '10', '5', 'sin precio'],
    ])
    const heads = [...el.querySelectorAll('thead th')]
    expect(heads.map(h => h.textContent)).toEqual(['Proveedor', 'Modelo', 'Llamadas', 'Entrada', 'Salida', 'Gasto'])
    expect(heads.slice(2).every(h => h.classList.contains('text-right'))).toBe(true)
    expect([...el.querySelectorAll('tbody tr:first-child td')].slice(2).every(c => c.classList.contains('text-right') && c.classList.contains('tabular-nums'))).toBe(true)
    expect(el.querySelector('[role="region"][tabindex="0"]')).not.toBeNull() // the table scrolls on a phone, reachable by keyboard

    expect(el.textContent).toContain('El gasto de OpenCode Go lo informa OpenCode; dentro del plan te cobran USD 0. El de Claude es un estimado con los precios públicos de Anthropic.')
    expect(el.textContent).not.toContain('No mostramos costo en dinero')
  })
})

describe('Estadísticas: gasto (S9)', () => {
  const open = () => { nav.query = new URLSearchParams('tab=estadisticas') }
  const withTotals = (t: Partial<typeof usage.totals>) => ({ ...usage, totals: { ...usage.totals, ...t } })
  const gasto = (el: HTMLElement) => {
    const dt = [...el.querySelectorAll('dl dt')].find(d => d.textContent === 'Gasto')!
    const dds = [] as Element[]
    for (let e = dt.nextElementSibling; e && e.tagName === 'DD'; e = e.nextElementSibling) dds.push(e)
    return { value: dds[0].textContent, hint: dds[1]?.textContent }
  }

  it('shows the Gasto tile from the list cost, with what was charged and the estimado badge', async () => {
    open()
    const { el, panel } = await mount(() => json(usage))
    expect(gasto(el)).toEqual({ value: 'USD 12,35estimado', hint: 'Cobrado: USD 0,50' })
    expect(panel().querySelector('dl')!.className).toContain('min-[820px]:grid-cols-5')
  })

  it.each([
    [0.004, '< USD 0,01'], [0.01, 'USD 0,01'], [0, 'USD 0,00'], [1234.5, 'USD 1.234,50'],
  ])('formats %s as %s, without the badge when nothing is estimated', async (amount, text) => {
    open()
    const { el } = await mount(() => json(withTotals({ listCostUsd: amount, costUsd: amount, estimated: false })))
    expect(gasto(el)).toEqual({ value: text, hint: `Cobrado: ${text}` })
  })

  it('draws the tokens chart by default and the list cost per day after choosing Gasto', async () => {
    open()
    const { el, panel } = await mount(() => json(usage))
    await vi.waitFor(() => expect(el.querySelector('[data-testid="bars"]')).not.toBeNull())
    const group = panel().querySelector<HTMLElement>('fieldset')!
    expect(group.querySelector('legend')!.textContent).toBe('Ver por día')
    const radios = [...group.querySelectorAll<HTMLInputElement>('input[type="radio"]')]
    expect(radios.map(r => r.parentElement!.textContent)).toEqual(['Tokens', 'Gasto'])
    expect(radios.map(r => r.checked)).toEqual([true, false])
    expect(el.querySelector('#ai-usage-days')!.textContent).toBe('Tokens por día')
    expect(el.querySelector('[data-testid="bars"]')!.getAttribute('data-metric')).toBe('tokens')

    await act(async () => { radios[1].click() })
    expect(radios.map(r => r.checked)).toEqual([false, true])
    expect(el.querySelector('#ai-usage-days')!.textContent).toBe('Gasto por día')
    const bars = el.querySelector('[data-testid="bars"]')!
    expect(bars.getAttribute('data-metric')).toBe('cost')
    expect(bars.getAttribute('data-last-cost')).toBe('12.3456')
    expect(el.querySelector('ul.sr-only')!.textContent).toBe('05/12: USD 12,35')
  })

  it('does not refetch when the chart toggle changes', async () => {
    open()
    const { panel, usageCalls, planCalls } = await mount(() => json(usage))
    await act(async () => { panel().querySelectorAll<HTMLInputElement>('fieldset input')[1].click() })
    expect([usageCalls(), planCalls()]).toEqual([1, 1])
  })
})

describe('Estadísticas: Tu plan (S9)', () => {
  const open = () => { nav.query = new URLSearchParams('tab=estadisticas') }
  const plan = (m: unknown = meters) => () => json({ provider: 'opencode-go', meters: m })
  const card = (el: HTMLElement) => el.querySelector<HTMLElement>('section[aria-labelledby="ai-usage-plan"]')

  it('fetches the plan with the tab and shows the three meters with progress bars, percent and Argentine reset times', async () => {
    open()
    const { el, planCalls, panel } = await mount(() => json(usage), plan())
    expect(planCalls()).toBe(1)
    const c = card(el)!
    expect(c.querySelector('#ai-usage-plan')!.textContent).toBe('Tu plan')
    expect(panel().querySelector('section')).toBe(c) // at the top
    const bars = [...c.querySelectorAll('[role="progressbar"]')]
    expect(bars.map(b => [b.getAttribute('aria-label'), b.getAttribute('aria-valuenow'), b.getAttribute('aria-valuemin'), b.getAttribute('aria-valuemax')])).toEqual([
      ['Últimas 5 horas', '42', '0', '100'],
      ['Esta semana', '100', '0', '100'],
      ['Este mes', '7', '0', '100'],
    ])
    const items = [...c.querySelectorAll('li')].map(li => li.textContent)
    expect(items[0]).toContain('Últimas 5 horas')
    expect(items[0]).toContain('42 %')
    expect(items[0]).toContain('Se reinicia lun 7/12, 21:00') // 2026-12-08T00:00Z is 21:00 in Argentina (UTC-3)
    expect(items[1]).toContain('Se reinicia jue 10/12, 12:30')
    expect(items[2]).toContain('Se reinicia vie 1/1, 00:00') // midnight is 00:00, never 24:00
  })

  it('marks a rate-limited meter in danger color with "Llegaste al límite", and only that one', async () => {
    open()
    const { el } = await mount(() => json(usage), plan())
    const items = [...card(el)!.querySelectorAll('li')]
    expect(items.map(li => li.textContent!.includes('Llegaste al límite'))).toEqual([false, true, false])
    expect(items[1].querySelector('.text-danger')).not.toBeNull()
    expect(items[1].querySelector('[role="progressbar"]')!.firstElementChild!.className).toContain('bg-danger-dot')
    expect(items[0].querySelector('.text-danger')).toBeNull()
    expect(items[0].querySelector('[role="progressbar"]')!.firstElementChild!.className).not.toContain('danger')
  })

  it('shows nothing for the plan when the provider has no meters', async () => {
    open()
    const { el } = await mount(() => json(usage), plan(null))
    expect(card(el)).toBeNull()
    expect(el.textContent).not.toContain('Tu plan')
    expect(el.textContent).not.toContain('No pudimos leer el uso de tu plan.')
    expect(el.textContent).toContain('Preguntas')
  })

  it('shows one quiet line when the plan could not be read, and keeps every stat', async () => {
    open()
    const { el } = await mount(() => json(usage), () => json({ provider: 'opencode-go', meters: null, error: 'No pudimos leer el uso de tu plan.' }))
    expect(el.textContent).toContain('No pudimos leer el uso de tu plan.')
    expect(el.querySelector('[role="alert"]')).toBeNull()
    expect(el.querySelector('[role="progressbar"]')).toBeNull()
    expect(el.textContent).toContain('Preguntas')
    expect(el.querySelector('table')).not.toBeNull()
  })

  it('treats a failing plan request the same way, but stays silent when the assistant is not configured (409, 503)', async () => {
    open()
    const failing = await mount(() => json(usage), () => json({ error: 'boom' }, 500))
    expect(failing.el.textContent).toContain('No pudimos leer el uso de tu plan.')
    expect(failing.el.querySelector('[role="alert"]')).toBeNull()
    expect(failing.el.textContent).toContain('Preguntas')
    document.body.innerHTML = ''
    for (const status of [409, 503]) {
      const { el } = await mount(() => json(usage), () => json({ error: 'x' }, status))
      expect(el.textContent).not.toContain('No pudimos leer el uso de tu plan.')
      expect(el.textContent).toContain('Preguntas')
      document.body.innerHTML = ''
    }
  })

  it('has its own loading skeleton and does not hold the stats back', async () => {
    open()
    const { el } = await mount(() => json(usage), () => new Promise<Response>(() => {}))
    expect(el.querySelector('[role="status"][aria-label="Cargando tu plan"]')).not.toBeNull()
    expect(el.textContent).toContain('Preguntas')
  })

  it('a failing usage request does not hide the plan, and Reintentar does not refetch the plan', async () => {
    open()
    const { el, planCalls } = await mount(() => json({ error: 'Falló la consulta' }, 500), plan())
    expect(el.querySelector('[role="alert"]')!.textContent).toContain('Falló la consulta')
    expect(el.querySelectorAll('[role="progressbar"]').length).toBe(3)
    const retry = [...el.querySelectorAll('button')].find(b => b.textContent === 'Reintentar')!
    await act(async () => { retry.click() }); await flush()
    expect(planCalls()).toBe(1)
  })

  it('keeps the page within the phone width: the root column cannot grow past its container', async () => {
    open()
    const { el } = await mount(() => json(usage), plan())
    expect(el.querySelector('[role="tabpanel"]:not([hidden]) [class*="grid-cols-[minmax(0,1fr)]"]')).not.toBeNull()
  })
})
