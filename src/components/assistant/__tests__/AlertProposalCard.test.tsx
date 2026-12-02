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
    expect([...el.querySelectorAll('button')].map(b => b.textContent)).toEqual(['Crear alerta', 'Cancelar'])
    await flush()
    expect(calls).toEqual([])
  })

  it('shows source, target and timeframe of an indicator condition', async () => {
    const { el } = await mount('pending', () => json({}), { ...alert, ticker: 'MELI', source: 'price', target: 'ema50.ema50', operator: 'crosses', value: null, timeframe: '1d', periods: { ema50: 50 } })
    expect(el.textContent).toContain('MELI')
    expect(el.textContent).toMatch(/Precio cruza EMA 50/)
    expect(el.textContent).toContain('1D')
  })

  it('creates with POST, then PATCHes created, and shows the final state with a toast', async () => {
    const { el, calls, click } = await mount('pending', (url, init) => init?.method === 'POST' ? json({ alert: { id: 'a1' } }, 201) : new Response(null, { status: 204 }))
    await click('Crear alerta')
    expect(calls).toEqual([
      { url: '/api/price-alerts', method: 'POST', body: alert },
      { url: '/api/ai/chats/c1/proposals/call_1', method: 'PATCH', body: { status: 'created' } },
    ])
    expect(el.textContent).toContain('Alerta creada')
    expect(el.querySelectorAll('button')).toHaveLength(0)
    expect(toast.success).toHaveBeenCalledWith('Alerta creada')
  })

  it('on a rejected alert shows the error, does not PATCH and stays pending', async () => {
    const { el, calls, click } = await mount('pending', () => json({ error: 'El valor de la alerta tiene que ser un número' }, 400))
    await click('Crear alerta')
    expect(calls.map(c => c.method)).toEqual(['POST'])
    expect(el.querySelector('[role="alert"]')?.textContent).toBe('El valor de la alerta tiene que ser un número')
    expect([...el.querySelectorAll('button')].map(b => b.textContent)).toEqual(['Crear alerta', 'Cancelar'])
    expect(toast.success).not.toHaveBeenCalled()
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
