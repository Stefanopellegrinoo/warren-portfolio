// odd/tasks/ai-experience.md S4, T7: the daily summary card on Resumen. It asks GET /api/ai/summary once per page load and
// shows each state of the answer: loading, ready, error (with a retry), not set up (a link) and empty (nothing).
import { describe, it, expect, vi, afterEach, beforeEach } from 'vitest'
import { createRoot, type Root } from 'react-dom/client'
import { act } from 'react-dom/test-utils'

// Node 25 ships a stub localStorage without methods; the assistant remembers its state in a real one.
vi.hoisted(() => {
  const data = new Map<string, string>()
  Object.defineProperty(globalThis, 'localStorage', {
    configurable: true,
    value: { getItem: (k: string) => data.get(k) ?? null, setItem: (k: string, v: string) => void data.set(k, v), removeItem: (k: string) => void data.delete(k), clear: () => data.clear() },
  })
})

import DailySummaryCard from '../DailySummaryCard'
import { clearAssistantQuestion, pendingAssistantQuestion } from '@/components/assistant/open-state'

;(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true

const READY = { status: 'ready', summary: { day: '2026-12-07', text: '- Subió **GGAL** +3,2%.\n- AAPL pesó -1,4%.', provider: 'opencode-go', model: 'kimi-k3', createdAt: '2026-12-07T15:00:00.000Z' } }
const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } })
const fetchMock = vi.fn()
let roots: Root[] = []

async function mount() {
  const el = document.createElement('div')
  document.body.appendChild(el)
  const root = createRoot(el)
  roots.push(root)
  await act(async () => { root.render(<DailySummaryCard />) })
  await act(async () => {}) // the fetch settles
  return el
}
const button = (el: HTMLElement, name: string) => [...el.querySelectorAll('button')].find(b => b.textContent?.includes(name))

beforeEach(() => { fetchMock.mockReset().mockResolvedValue(json(READY)); vi.stubGlobal('fetch', fetchMock) })
afterEach(() => {
  act(() => roots.forEach(r => r.unmount()))
  roots = []
  document.body.innerHTML = ''
  localStorage.clear()
  clearAssistantQuestion()
  vi.unstubAllGlobals()
})

describe('DailySummaryCard', () => {
  it('asks GET /api/ai/summary once per page load and never polls', async () => {
    vi.useFakeTimers()
    try {
      await mount()
      await act(async () => { await vi.advanceTimersByTimeAsync(10 * 60_000) })
      expect(fetchMock).toHaveBeenCalledTimes(1)
      expect(fetchMock.mock.calls[0][0]).toBe('/api/ai/summary')
      expect(fetchMock.mock.calls[0][1]?.method ?? 'GET').toBe('GET')
    } finally { vi.useRealTimers() }
  })

  it('while generating: the title and "Armando el resumen de hoy…" in a polite live region', async () => {
    fetchMock.mockReturnValue(new Promise(() => {}))
    const el = await mount()
    expect(el.querySelector('h2')!.textContent).toBe('Resumen del día')
    const live = el.querySelector('[aria-live="polite"]')!
    expect(live.textContent).toContain('Armando el resumen de hoy…')
    expect(live.getAttribute('aria-busy')).toBe('true')
    expect(el.querySelector('button')).toBeNull()
  })

  it('the loading skeleton respects prefers-reduced-motion', async () => {
    fetchMock.mockReturnValue(new Promise(() => {}))
    const el = await mount()
    const pulses = [...el.querySelectorAll('[class*="animate-pulse"]')]
    expect(pulses.length).toBeGreaterThan(0)
    expect(pulses.every(p => p.className.includes('motion-safe:animate-pulse'))).toBe(true)
  })

  it('ready: the title, the Argentina date, the text through RichText, the model footer and "Preguntar más"', async () => {
    const el = await mount()
    expect(el.querySelector('h2')!.textContent).toBe('Resumen del día')
    expect(el.textContent).toContain('lunes, 7 de diciembre')
    expect(el.querySelectorAll('li')).toHaveLength(2) // bullets rendered, not shown as "- "
    expect(el.querySelector('strong')!.textContent).toBe('GGAL')
    expect(el.textContent).not.toContain('**')
    expect(el.textContent).toContain('Lo armó tu asistente con kimi-k3 · se renueva mañana')
    expect(button(el, 'Preguntar más')).toBeTruthy()
    expect(el.querySelector('[aria-live="polite"]')!.getAttribute('aria-busy')).toBe('false')
    expect(el.textContent).not.toContain('Armando el resumen')
  })

  it('keeps a currency with its signed amount, and a number with its %, from splitting across lines', async () => {
    fetchMock.mockResolvedValue(json({ ...READY, summary: { ...READY.summary, text: '- **US$ +72,90** (+0,59 %) y ARS −1.200,00.' } }))
    const el = await mount()
    expect(el.querySelector('li')!.textContent).toBe('US$ +72,90 (+0,59 %) y ARS −1.200,00.')
  })

  it('a model text never renders a link, an image or HTML', async () => {
    fetchMock.mockResolvedValue(json({ ...READY, summary: { ...READY.summary, text: '- [clic](http://x.test) ![i](http://x.test/a.png) <b>hola</b>' } }))
    const el = await mount()
    expect(el.querySelector('a, img, b')).toBeNull()
  })

  it('"Preguntar más" opens the assistant with the fixed question', async () => {
    const el = await mount()
    await act(async () => { button(el, 'Preguntar más')!.click() })
    expect(pendingAssistantQuestion()).toBe('Contame más del resumen de hoy de mi cartera.')
  })

  it('error: the message and "Reintentar", which asks again and shows the result', async () => {
    fetchMock.mockResolvedValueOnce(json({ status: 'error', message: 'Tu clave de API no es válida.' }))
    const el = await mount()
    expect(el.textContent).toContain('Tu clave de API no es válida.')
    expect(el.textContent).not.toContain('Armando el resumen')
    expect(button(el, 'Preguntar más')).toBeUndefined()
    await act(async () => { button(el, 'Reintentar')!.click() })
    await act(async () => {})
    expect(fetchMock).toHaveBeenCalledTimes(2)
    expect(el.textContent).toContain('Lo armó tu asistente con kimi-k3')
    expect(button(el, 'Reintentar')).toBeUndefined()
  })

  it('"Reintentar" shows the loading state again while it waits', async () => {
    fetchMock.mockResolvedValueOnce(json({ status: 'error', message: 'x' }))
    const el = await mount()
    fetchMock.mockReturnValue(new Promise(() => {}))
    await act(async () => { button(el, 'Reintentar')!.click() })
    expect(el.textContent).toContain('Armando el resumen de hoy…')
    expect(button(el, 'Reintentar')).toBeUndefined()
  })

  it.each([
    ['a network failure', () => fetchMock.mockRejectedValue(new TypeError('failed'))],
    ['an HTTP 500', () => fetchMock.mockResolvedValue(json({ error: 'No se pudo completar la operación' }, 500))],
    ['a body that is not JSON', () => fetchMock.mockResolvedValue(new Response('<html>', { status: 200 }))],
    ['an unknown status', () => fetchMock.mockResolvedValue(json({ status: 'weird' }))],
  ])('%s is the error state with a retry', async (_, setup) => {
    setup()
    const el = await mount()
    expect(el.textContent).toContain('No pudimos armar el resumen de hoy.')
    expect(button(el, 'Reintentar')).toBeTruthy()
  })

  it('a 429 shows the server\'s wait message with a retry', async () => {
    fetchMock.mockResolvedValue(json({ error: 'Hiciste demasiados pedidos seguidos. Esperá un minuto y probá de nuevo.' }, 429))
    const el = await mount()
    expect(el.textContent).toContain('Hiciste demasiados pedidos seguidos.')
    expect(button(el, 'Reintentar')).toBeTruthy()
  })

  it('not set up: one line linking to /asistente', async () => {
    fetchMock.mockResolvedValue(json({ status: 'not_set_up' }))
    const el = await mount()
    const link = el.querySelector('a')!
    expect(link.getAttribute('href')).toBe('/asistente')
    expect(link.textContent).toBe('Configurá el asistente para ver un resumen de tu cartera cada día.')
    expect(el.querySelector('button')).toBeNull()
  })

  it('a 503 (assistant not configured on the server) shows nothing at all', async () => {
    fetchMock.mockResolvedValue(json({ error: 'El asistente no está configurado.' }, 503))
    const el = await mount()
    expect(el.innerHTML).toBe('')
  })

  it('empty: the card is hidden', async () => {
    fetchMock.mockResolvedValue(json({ status: 'empty' }))
    const el = await mount()
    expect(el.innerHTML).toBe('')
  })

  it('a 401 shows nothing: the page is leaving the session anyway', async () => {
    fetchMock.mockResolvedValue(json({ error: 'Tu sesión venció. Volvé a ingresar.' }, 401))
    const el = await mount()
    expect(el.innerHTML).toBe('')
  })

  it('the buttons are real buttons with a visible focus outline and a 44 px target on phones', async () => {
    fetchMock.mockResolvedValueOnce(json({ status: 'error', message: 'x' }))
    const el = await mount()
    for (const b of [button(el, 'Reintentar')!]) {
      expect(b.tagName).toBe('BUTTON')
      expect(b.getAttribute('type')).toBe('button')
      expect(b.className).toContain('focus-visible:outline')
      expect(b.className).toContain('max-[819px]:min-h-11')
    }
    fetchMock.mockResolvedValue(json(READY))
    await act(async () => { button(el, 'Reintentar')!.click() })
    await act(async () => {})
    const more = button(el, 'Preguntar más')!
    expect(more.className).toContain('focus-visible:outline')
    expect(more.className).toContain('max-[819px]:min-h-11')
  })

  it('has no hard-coded colors and does not overflow a narrow screen', async () => {
    const el = await mount()
    expect(el.innerHTML).not.toMatch(/#[0-9a-f]{3,8}\b|rgb\(|\[#/i)
    expect(el.querySelector('section')!.className).toContain('min-w-0')
  })
})
