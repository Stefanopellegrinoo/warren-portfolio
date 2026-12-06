// odd/tasks/ai-assistant.md S5: an alert is created only by the user's click, through POST /api/price-alerts.
import { describe, it, expect, vi, afterEach } from 'vitest'
import { createRoot } from 'react-dom/client'
import { act } from 'react-dom/test-utils'

const toast = vi.hoisted(() => ({ success: vi.fn(), error: vi.fn() }))
vi.mock('sonner', () => ({ toast }))
import AlertProposalCard from '../AlertProposalCard'

;(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true
afterEach(() => { vi.unstubAllGlobals(); document.body.innerHTML = ''; vi.clearAllMocks() })

const alert = { ticker: 'GGAL', type: 'price', name: 'GGAL baja de 6.000', operator: 'crosses_below', value: 6000, source: 'price', target: 'value', timeframe: null, periods: null, color: null }
const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status })
const flush = () => act(async () => { await new Promise(r => setTimeout(r, 0)) })

async function mount(status: 'pending' | 'created' | 'cancelled', handler: (url: string, init?: RequestInit) => Response, a: Record<string, unknown> = alert) {
  const calls: { url: string; method: string; body: unknown }[] = []
  vi.stubGlobal('fetch', vi.fn(async (url: string, init?: RequestInit) => {
    calls.push({ url, method: init?.method ?? 'GET', body: init?.body ? JSON.parse(String(init.body)) : undefined })
    return handler(url, init)
  }))
  const el = document.createElement('div')
  document.body.appendChild(el)
  const root = createRoot(el)
  await act(async () => { root.render(<AlertProposalCard chatId="c1" proposal={{ proposalId: 'call_1', alert: a as never, status }} />) })
  const click = async (name: string) => {
    await act(async () => { [...el.querySelectorAll('button')].find(b => b.textContent === name)!.click() })
    await flush()
  }
  return { el, calls, click }
}

describe('AlertProposalCard', () => {
  it('shows the ticker and the condition and creates nothing by itself', async () => {
    const { el, calls } = await mount('pending', () => json({}))
    expect(el.textContent).toContain('GGAL')
    expect(el.textContent).toContain('Baja de 6.000,00')
    expect([...el.querySelectorAll('button')].map(b => b.textContent)).toEqual(['Cancelar', 'Crear alerta'])
    await flush()
    expect(calls).toEqual([])
  })

  it('shows source, target and timeframe of an indicator condition', async () => {
    const { el } = await mount('pending', () => json({}), { ...alert, ticker: 'MELI', source: 'price', target: 'ema50.ema50', operator: 'crosses', value: null, timeframe: '1d', periods: { ema50: 50 } })
    expect(el.textContent).toContain('MELI')
    expect(el.textContent).toMatch(/Precio cruza EMA 50/)
    expect(el.textContent).toContain('1D')
  })

  const PATCH_URL = '/api/ai/chats/c1/proposals/call_1'
  const buttons = (el: HTMLElement) => [...el.querySelectorAll('button')]
  const enabled = (el: HTMLElement) => buttons(el).map(b => [b.textContent, !b.disabled])

  it('claims with PATCH created, then POSTs the alert, and shows the final state with a toast', async () => {
    const { el, calls, click } = await mount('pending', (url, init) => init?.method === 'POST' ? json({ alert: { id: 'a1' } }, 201) : new Response(null, { status: 204 }))
    await click('Crear alerta')
    expect(calls).toEqual([
      { url: PATCH_URL, method: 'PATCH', body: { status: 'created' } },
      { url: '/api/price-alerts', method: 'POST', body: alert },
    ])
    expect(el.textContent).toContain('Alerta creada')
    expect(el.querySelectorAll('button')).toHaveLength(0)
    expect(el.querySelector('[role="alert"]')).toBeNull()
    expect(toast.success).toHaveBeenCalledWith('Alerta creada')
  })

  it('disables both buttons while a request is in flight', async () => {
    let release!: () => void
    const gate = new Promise<void>(r => { release = r })
    const { el, calls } = await mount('pending', () => new Response(null, { status: 204 }))
    vi.stubGlobal('fetch', vi.fn(async (url: string, init?: RequestInit) => {
      calls.push({ url, method: init?.method ?? 'GET', body: undefined })
      await gate
      return init?.method === 'POST' ? json({ alert: { id: 'a1' } }, 201) : new Response(null, { status: 204 })
    }))
    await act(async () => { buttons(el).find(b => b.textContent === 'Crear alerta')!.click() })
    expect(enabled(el)).toEqual([['Cancelar', false], ['Creando', false]])
    await act(async () => { release(); await new Promise(r => setTimeout(r, 0)) })
    await flush()
    expect(el.textContent).toContain('Alerta creada')
  })

  it('a claim 409 calls no POST, shows the message and renders the resolved state without buttons', async () => {
    const { el, calls, click } = await mount('pending', () => json({ error: 'Esa propuesta ya se resolvió.' }, 409))
    await click('Crear alerta')
    expect(calls).toEqual([{ url: PATCH_URL, method: 'PATCH', body: { status: 'created' } }])
    expect(el.querySelector('[role="alert"]')?.textContent).toBe('Esa propuesta ya se resolvió.')
    expect(el.querySelectorAll('button')).toHaveLength(0)
    expect(toast.success).not.toHaveBeenCalled()
  })

  it('a claim error shows it, calls no POST and stays pending', async () => {
    const { el, calls, click } = await mount('pending', () => json({ error: 'Algo falló' }, 500))
    await click('Crear alerta')
    expect(calls).toEqual([{ url: PATCH_URL, method: 'PATCH', body: { status: 'created' } }])
    expect(el.querySelector('[role="alert"]')?.textContent).toBe('Algo falló')
    expect(enabled(el)).toEqual([['Cancelar', true], ['Crear alerta', true]])
  })

  it('a claim network failure shows the generic message, calls no POST and stays pending', async () => {
    const { el, calls, click } = await mount('pending', () => { throw new Error('offline') })
    await click('Crear alerta')
    expect(calls.map(c => c.method)).toEqual(['PATCH'])
    expect(el.querySelector('[role="alert"]')?.textContent).toBe('No se pudo crear la alerta.')
    expect(enabled(el)).toEqual([['Cancelar', true], ['Crear alerta', true]])
  })

  // The POST answered 4xx (validation, rate limit): the alert certainly was not created, so the claim is reverted.
  it.each([[400, 'El valor de la alerta tiene que ser un número'], [429, 'Hiciste demasiados pedidos seguidos. Esperá un minuto y probá de nuevo.']])('a POST %i shows the error, reverts the claim with PATCH pending and re-enables the buttons', async (status, error) => {
    const { el, calls, click } = await mount('pending', (url, init) => init?.method === 'POST' ? json({ error }, status) : new Response(null, { status: 204 }))
    await click('Crear alerta')
    expect(calls).toEqual([
      { url: PATCH_URL, method: 'PATCH', body: { status: 'created' } },
      { url: '/api/price-alerts', method: 'POST', body: alert },
      { url: PATCH_URL, method: 'PATCH', body: { status: 'pending' } },
    ])
    expect(el.querySelector('[role="alert"]')?.textContent).toBe(error)
    expect(enabled(el)).toEqual([['Cancelar', true], ['Crear alerta', true]])
    expect(toast.success).not.toHaveBeenCalled()
  })

  // A 5xx or a lost response may hide a created alert (the insert can succeed and a later step throw): never re-arm the buttons.
  const UNKNOWN = 'No pude confirmar si la alerta se creó. Revisá tus alertas antes de crearla de nuevo.'
  it.each([
    ['a POST 500', () => json({ error: 'No se pudo completar la operación' }, 500)],
    ['a POST fetch that throws', () => { throw new Error('offline') }],
  ])('%s keeps the proposal created, without buttons, says the outcome is unknown and does not revert', async (_n, post) => {
    const { el, calls, click } = await mount('pending', (url, init) => init?.method === 'POST' ? post() : new Response(null, { status: 204 }))
    await click('Crear alerta')
    expect(calls).toEqual([
      { url: PATCH_URL, method: 'PATCH', body: { status: 'created' } },
      { url: '/api/price-alerts', method: 'POST', body: alert },
    ])
    expect(el.querySelector('[role="alert"]')?.textContent).toBe(UNKNOWN)
    expect(el.querySelectorAll('button')).toHaveLength(0)
    expect(toast.success).not.toHaveBeenCalled()
  })

  it('a rejected alert whose revert fails keeps the buttons visible and the error', async () => {
    const { el, calls, click } = await mount('pending', (url, init) => {
      if (init?.method === 'POST') return json({ error: 'Límite de alertas' }, 400)
      return (JSON.parse(String(init?.body)) as { status: string }).status === 'created' ? new Response(null, { status: 204 }) : json({ error: 'down' }, 500)
    })
    await click('Crear alerta')
    expect(calls.map(c => c.method)).toEqual(['PATCH', 'POST', 'PATCH'])
    expect(el.querySelector('[role="alert"]')?.textContent).toBe('Límite de alertas')
    expect(enabled(el)).toEqual([['Cancelar', true], ['Crear alerta', true]])
  })

  it('cancel PATCHes cancelled and creates nothing', async () => {
    const { el, calls, click } = await mount('pending', () => new Response(null, { status: 204 }))
    await click('Cancelar')
    expect(calls).toEqual([{ url: '/api/ai/chats/c1/proposals/call_1', method: 'PATCH', body: { status: 'cancelled' } }])
    expect(el.textContent).toContain('Propuesta cancelada')
    expect(el.querySelectorAll('button')).toHaveLength(0)
  })

  it.each([['created', 'Alerta creada'], ['cancelled', 'Propuesta cancelada']] as const)('a reopened %s proposal shows its final state, no buttons', async (status, text) => {
    const { el, calls } = await mount(status, () => json({}))
    expect(el.textContent).toContain(text)
    expect(el.textContent).toContain('GGAL')
    expect(el.querySelectorAll('button')).toHaveLength(0)
    expect(calls).toEqual([])
  })
})

describe('AlertProposalCard: states of the design', () => {
  const buttons = (el: HTMLElement) => [...el.querySelectorAll('button')]
  const card = (el: HTMLElement) => el.querySelector<HTMLElement>('[role="group"]')!
  const badge = (el: HTMLElement) => el.querySelector('[data-badge]')?.textContent

  it('sin crear: a "Sin crear" warn badge, the rows and the promise that nothing exists yet', async () => {
    const { el } = await mount('pending', () => json({}))
    expect(el.querySelector('header')!.textContent).toContain('Propuesta de alerta')
    expect(badge(el)).toBe('Sin crear')
    expect(el.querySelector('[data-badge]')!.className).toContain('bg-warn-soft')
    expect([...el.querySelectorAll('dt')].map(d => d.textContent)).toEqual(['Activo', 'Condición'])
    expect(el.querySelector('dl')!.textContent).toContain('GGAL')
    expect(el.textContent).toContain('No se crea nada hasta que confirmes.')
  })

  it('shows the interval row of an indicator condition', async () => {
    const { el } = await mount('pending', () => json({}), { ...alert, source: 'price', target: 'ema50.ema50', operator: 'crosses', value: null, timeframe: '1d', periods: { ema50: 50 } })
    expect([...el.querySelectorAll('dt')].map(d => d.textContent)).toEqual(['Activo', 'Condición', 'Intervalo'])
  })

  it('creando: the card is busy, the badge says so and the confirm button shows a spinner', async () => {
    let release!: () => void
    const gate = new Promise<void>(r => { release = r })
    const { el } = await mount('pending', () => new Response(null, { status: 204 }))
    vi.stubGlobal('fetch', vi.fn(async (_url: string, init?: RequestInit) => {
      await gate
      return init?.method === 'POST' ? json({ alert: { id: 'a1' } }, 201) : new Response(null, { status: 204 })
    }))
    await act(async () => { buttons(el).find(b => b.textContent === 'Crear alerta')!.click() })
    expect(card(el).getAttribute('aria-busy')).toBe('true')
    expect(badge(el)).toBe('Creando…')
    expect(buttons(el).find(b => b.textContent === 'Creando')!.querySelector('svg.animate-spin')).not.toBeNull()
    await act(async () => { release(); await new Promise(r => setTimeout(r, 0)) })
    await flush()
    expect(card(el).getAttribute('aria-busy')).toBeNull()
  })

  it('creada: an "Activa" ok badge and "Ver en Alertas", a link to the alerts, no buttons', async () => {
    const { el, click } = await mount('pending', (url, init) => init?.method === 'POST' ? json({ alert: { id: 'a1' } }, 201) : new Response(null, { status: 204 }))
    await click('Crear alerta')
    expect(badge(el)).toBe('Activa')
    expect(el.querySelector('header')!.className).toContain('bg-ok-soft')
    const link = el.querySelector('a')!
    expect(link.textContent).toBe('Ver en Alertas')
    expect(link.getAttribute('href')).toBe('/strategies')
    expect(el.textContent).toContain('Aparece en tu lista de alertas.')
    expect(el.querySelectorAll('button')).toHaveLength(0)
  })

  it('a reopened created proposal links to the alerts too', async () => {
    const { el } = await mount('created', () => json({}))
    expect(el.querySelector('a')!.getAttribute('href')).toBe('/strategies')
  })

  it('cancelada: a neutral header and the message that nothing was created, no link', async () => {
    const { el } = await mount('cancelled', () => json({}))
    expect(el.querySelector('header')!.className).toContain('bg-neutral-soft')
    expect(el.textContent).toContain('No se creó ninguna alerta. Podés pedírmela de nuevo cuando quieras.')
    expect(el.querySelector('a')).toBeNull()
  })

  it('error: a danger header over the message (the only role=alert), and the proposal stays', async () => {
    const { el, click } = await mount('pending', (url, init) => init?.method === 'POST' ? json({ error: 'El valor de la alerta tiene que ser un número' }, 400) : new Response(null, { status: 204 }))
    await click('Crear alerta')
    expect(el.querySelector('header')!.className).toContain('bg-danger-soft')
    expect(el.querySelector('header')!.textContent).toContain('No se pudo crear la alerta')
    expect(el.querySelectorAll('[role="alert"]')).toHaveLength(1)
    expect(el.textContent).toContain('Tu propuesta sigue acá.')
    expect(buttons(el).map(b => b.textContent)).toEqual(['Cancelar', 'Crear alerta'])
  })
})
