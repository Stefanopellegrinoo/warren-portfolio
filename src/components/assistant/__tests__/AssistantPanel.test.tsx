// odd/tasks/ai-assistant.md S3, S5, S6: the side panel (settings gate, context, streaming, proposals, saved chats).
import { describe, it, expect, vi, afterEach, beforeEach } from 'vitest'
import { createRoot } from 'react-dom/client'
import { act } from 'react-dom/test-utils'

// Node 25 ships a stub localStorage without methods; the chart store persists into a real one (hoisted: it
// is read when the store module loads).
vi.hoisted(() => {
  const stored = new Map<string, string>()
  Object.defineProperty(globalThis, 'localStorage', {
    configurable: true,
    value: { getItem: (k: string) => stored.get(k) ?? null, setItem: (k: string, v: string) => void stored.set(k, v), removeItem: (k: string) => void stored.delete(k), clear: () => stored.clear() },
  })
})

vi.mock('sonner', () => ({ toast: { success: vi.fn(), error: vi.fn() } }))
import AssistantPanel from '../AssistantPanel'
import { askAssistant, clearAssistantQuestion, isAssistantBusy, pendingAssistantQuestion } from '../open-state'
import { ADVICE_NOTICE, REFUSAL, RETRACTION } from '@/lib/ai/guard'
import { useChartStore } from '@/lib/store/chart-store'

;(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true
// Every mounted panel listens to askAssistant: unmount them, or a finished test's panel would answer the next one's question.
const roots: ReturnType<typeof createRoot>[] = []
afterEach(() => { act(() => { roots.splice(0).forEach(r => r.unmount()) }); vi.unstubAllGlobals(); document.body.innerHTML = '' })

const settings = { provider: 'anthropic', model: 'claude-x', hasKey: true, updatedAt: '2026-12-01T10:00:00Z' }
const alert = { ticker: 'GGAL', type: 'price', name: 'GGAL baja de 6.000', operator: 'crosses_below', value: 6000, source: 'price', target: 'value', timeframe: null, periods: null, color: null }
const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status })
const sse = (...events: unknown[]) => events.map(e => `data: ${JSON.stringify(e)}\n\n`).join('')
const flush = () => act(async () => { await new Promise(r => setTimeout(r, 0)) })

/** A response whose body the test feeds chunk by chunk. */
function liveStream() {
  const encoder = new TextEncoder()
  let controller!: ReadableStreamDefaultController<Uint8Array>
  const body = new ReadableStream<Uint8Array>({ start(c) { controller = c } })
  return {
    response: new Response(body, { status: 200, headers: { 'content-type': 'text/event-stream' } }),
    push: async (text: string) => { controller.enqueue(encoder.encode(text)); await flush() },
    error: () => controller.error(new DOMException('The operation was aborted.', 'AbortError')),
    close: async () => { controller.close(); await flush() },
  }
}

type Handler = (url: string, init?: RequestInit) => Response | Promise<Response>
interface Call { url: string; method: string; body: unknown; signal?: AbortSignal | null }

async function mount(handler: Handler, o: { pathname?: string; open?: boolean; onClose?: () => void } = {}) {
  const calls: Call[] = []
  vi.stubGlobal('fetch', vi.fn(async (url: string, init?: RequestInit) => {
    calls.push({ url, method: init?.method ?? 'GET', body: init?.body ? JSON.parse(String(init.body)) : undefined, signal: init?.signal })
    return handler(url, init)
  }))
  const el = document.createElement('div')
  document.body.appendChild(el)
  const root = createRoot(el)
  roots.push(root)
  const onClose = o.onClose ?? vi.fn()
  const render = (open: boolean) => act(async () => { root.render(<AssistantPanel open={open} onClose={onClose} pathname={o.pathname ?? '/dashboard'} />) })
  await render(o.open ?? true)
  await flush()
  const input = () => el.querySelector<HTMLTextAreaElement>('textarea')!
  const button = (name: string) => [...el.querySelectorAll('button')].find(b => (b.getAttribute('aria-label') ?? b.textContent) === name)
  const click = async (name: string) => { await act(async () => { button(name)!.click() }); await flush() }
  const type = async (value: string) => {
    await act(async () => {
      Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value')!.set!.call(input(), value)
      input().dispatchEvent(new Event('input', { bubbles: true }))
    })
  }
  const key = async (k: string, shiftKey = false) => {
    await act(async () => { input().dispatchEvent(new KeyboardEvent('keydown', { key: k, shiftKey, bubbles: true, cancelable: true })) })
    await flush()
  }
  const send = async (text: string) => { await type(text); await click('Enviar') }
  return { el, calls, input, button, click, type, key, send, render, onClose }
}

/** The window is narrower than 1200 px: the panel is a sheet (side sheet, bottom sheet under 820 px). jsdom has no matchMedia. */
const asSheet = () => vi.stubGlobal('matchMedia', (q: string) => ({ matches: q.includes('max-width: 1199px'), media: q, addEventListener() {}, removeEventListener() {} }))
const lastBot = (el: HTMLElement) => [...el.querySelectorAll<HTMLElement>('[data-role="assistant"]')].at(-1)!
const position = { ticker: 'NVDA', market: null, assetType: 'ACCION', valueUsd: 2487.6, weight: 0.199, dayChangePct: 0.031, pnlUsd: 1062.4, pnlPct: 0.745 }
const ago = (min: number) => new Date(Date.now() - min * 60_000).toISOString()
const SOURCE = 'Yahoo Finance'
const quote = (ticker: string, changePct: number | null, updatedAt: string | null = ago(2)) => ({ ticker, price: 7340, currency: 'USD', changePct, updatedAt })

const ready = (extra?: Handler): Handler => (url, init) => {
  if (url === '/api/ai/settings') return json({ providers: [], settings })
  if (url === '/api/ai/chats') return json({ chats: [] })
  return extra ? extra(url, init) : (() => { throw new Error(`unexpected fetch ${url}`) })()
}
const chatCall = (calls: Call[]) => calls.filter(c => c.url === '/api/ai/chat')

beforeEach(() => { useChartStore.setState({ symbol: 'BTCUSDT' }) })

describe('AssistantPanel: gate', () => {
  it('without settings explains and links to /asistente instead of a chat box', async () => {
    const { el } = await mount(() => json({ providers: [], settings: null }))
    expect(el.querySelector('a[href="/asistente"]')?.textContent).toBe('Configurar el asistente')
    expect(el.textContent).toContain('Falta conectar un proveedor de IA')
    expect(el.textContent).toMatch(/clave de API/)
    expect(el.textContent).toContain('Se guarda cifrada y nunca vuelve al navegador.')
    // The box stays but cannot be used, and says why.
    expect(el.querySelector('textarea')!.disabled).toBe(true)
    expect(el.querySelector<HTMLButtonElement>('button[aria-label="Enviar"]')!.disabled).toBe(true)
    expect(el.textContent).toContain('Escribir está deshabilitado hasta configurar el asistente.')
  })

  it('answers the not-configured server', async () => {
    const { el } = await mount(() => json({ error: 'El asistente no está configurado.' }, 503))
    expect(el.textContent).toContain('El asistente no está configurado en este servidor.')
    expect(el.querySelector('textarea')).toBeNull()
  })

  it('asks for nothing while closed and loads the settings once opened', async () => {
    const { calls, render } = await mount(ready(), { open: false })
    expect(calls).toEqual([])
    await render(true)
    await flush()
    expect(calls.map(c => c.url)).toEqual(['/api/ai/settings', '/api/ai/chats'])
  })
})

describe('AssistantPanel: accessibility', () => {
  it('is a labelled landmark with a labelled input, and focuses the input on open', async () => {
    const { el, input } = await mount(ready())
    expect(el.querySelector('aside')?.getAttribute('aria-label')).toBe('Asistente IA')
    expect(input().getAttribute('aria-label')).toBe('Mensaje para el asistente')
    expect(document.activeElement).toBe(input())
  })

  it('gives the focus back to the message box after sending with the button (the button turns into Detener)', async () => {
    const { input, type, button, click } = await mount(ready(url => (url === '/api/ai/chat' ? new Response(sse({ type: 'done' })) : json({}))))
    await type('hola')
    await act(async () => { button('Enviar')!.focus() })
    expect(document.activeElement).toBe(button('Enviar'))
    await click('Enviar')
    expect(document.activeElement).toBe(input())
  })

  it('scrolls to the end again once the follow-up suggestions appear under the answer (they shrink the conversation)', async () => {
    const { el, send } = await mount(ready(url => (url === '/api/ai/chat' ? new Response(sse({ type: 'text', text: 'Listo.' }, { type: 'done' })) : json({}))))
    const seen: boolean[] = []
    Object.defineProperty(el.querySelector('[role="log"]')!, 'scrollTop', {
      configurable: true, get: () => 0,
      set: () => { seen.push(el.querySelector('[aria-label="Sugerencias"]') !== null) },
    })
    await send('hola')
    await flush()
    expect(seen.length).toBeGreaterThan(0)
    expect(seen.at(-1)).toBe(true)
  })

  it('closes with Escape and with its close button', async () => {
    const { el, click, onClose } = await mount(ready())
    await act(async () => { el.querySelector('textarea')!.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true })) })
    expect(onClose).toHaveBeenCalledTimes(1)
    await click('Cerrar asistente')
    expect(onClose).toHaveBeenCalledTimes(2)
  })

  it('hides itself from the page when closed', async () => {
    const { el } = await mount(ready(), { open: false })
    expect(el.querySelector('aside')!.hidden).toBe(true)
  })
})

describe('AssistantPanel: layout', () => {
  it('docked (1200 px and up): no scrim, no dialog role, a 440 px column of the shell grid', async () => {
    const { el } = await mount(ready())
    const aside = el.querySelector('aside')!
    expect(aside.getAttribute('role')).toBeNull()
    expect(aside.getAttribute('aria-modal')).toBeNull()
    expect(el.querySelector('[data-scrim]')).toBeNull()
    for (const c of ['min-[1200px]:sticky', 'min-[1200px]:w-[440px]', 'min-[1200px]:col-start-3', 'min-[1200px]:h-dvh']) expect(aside.classList.contains(c), c).toBe(true)
  })

  it('under 1200 px it is a modal sheet: dialog role, a scrim that closes it, side sheet from 820 px and bottom sheet under', async () => {
    asSheet()
    const { el, onClose } = await mount(ready())
    const aside = el.querySelector('aside')!
    expect(aside.getAttribute('role')).toBe('dialog')
    expect(aside.getAttribute('aria-modal')).toBe('true')
    for (const c of ['max-[1199px]:fixed', 'max-[1199px]:right-0', 'max-[819px]:inset-x-0', 'max-[819px]:top-14', 'max-[819px]:bottom-0']) expect(aside.classList.contains(c), c).toBe(true)
    await act(async () => { el.querySelector<HTMLElement>('[data-scrim]')!.click() })
    expect(onClose).toHaveBeenCalledTimes(1)
  })

  it('a closed sheet draws no scrim', async () => {
    asSheet()
    const { el } = await mount(ready(), { open: false })
    expect(el.querySelector('[data-scrim]')).toBeNull()
  })

  it('traps Tab inside the sheet: from the last control to the first, and back with Shift+Tab', async () => {
    asSheet()
    const { el } = await mount(ready())
    const items = [...el.querySelectorAll<HTMLElement>('aside button:not([disabled]), aside a[href], aside textarea:not([disabled])')]
    const tab = async (from: HTMLElement, shiftKey: boolean) => {
      from.focus()
      const e = new KeyboardEvent('keydown', { key: 'Tab', shiftKey, bubbles: true, cancelable: true })
      await act(async () => { from.dispatchEvent(e) })
      return e.defaultPrevented
    }
    expect(await tab(items.at(-1)!, false)).toBe(true)
    expect(document.activeElement).toBe(items[0])
    expect(await tab(items[0], true)).toBe(true)
    expect(document.activeElement).toBe(items.at(-1))
  })

  it('docked, Tab is left alone', async () => {
    const { el } = await mount(ready())
    const last = [...el.querySelectorAll<HTMLElement>('aside button:not([disabled]), aside textarea')].at(-1)!
    last.focus()
    const e = new KeyboardEvent('keydown', { key: 'Tab', bubbles: true, cancelable: true })
    await act(async () => { last.dispatchEvent(e) })
    expect(e.defaultPrevented).toBe(false)
  })

  it('closing keeps the stream running: the answer goes on arriving into the closed panel, and the opener is told it is busy', async () => {
    const live = liveStream()
    const { el, send, render } = await mount(ready((url) => url === '/api/ai/chat' ? live.response : json({})))
    await send('hola')
    expect(isAssistantBusy()).toBe(true)
    await render(false)
    expect(el.querySelector('aside')!.hidden).toBe(true)
    expect(isAssistantBusy()).toBe(true)
    await live.push(sse({ type: 'text', text: 'Sigo acá.' }, { type: 'done' }))
    await live.close()
    expect(isAssistantBusy()).toBe(false)
    await render(true)
    expect(lastBot(el).textContent).toContain('Sigo acá.')
  })
})

describe('AssistantPanel: header and context', () => {
  it('has the mark, the title, history, new chat and close', async () => {
    const { el, button } = await mount(ready())
    expect(el.querySelector('header h2')!.textContent).toBe('Asistente')
    expect(el.querySelector('header [data-mark]')).not.toBeNull()
    for (const name of ['Chats', 'Nuevo chat', 'Cerrar asistente']) expect(button(name), name).toBeTruthy()
  })

  it.each([
    ['/dashboard', 'Resumen'],
    ['/trading', 'Gráficos'],
    ['/history', 'Operaciones'],
    ['/activo/BCBA%3AGGAL', 'GGAL'],
    ['/somewhere-else', 'esta página'],
  ])('on %s the context line says "Viendo %s · USD CCL"', async (pathname, page) => {
    const { el } = await mount(ready(), { pathname })
    expect(el.querySelector('[data-context]')!.textContent).toBe(`Viendo ${page} · USD CCL`)
  })
})

describe('AssistantPanel: suggestions and empty state', () => {
  const reply = ready((url) => url === '/api/ai/chat' ? new Response(sse({ type: 'done' })) : json({}))
  const chips = (el: HTMLElement) => [...el.querySelectorAll('[aria-label="Sugerencias"] button')].map(b => b.textContent)

  it('the empty state says what the assistant does and does not, and offers this page\'s suggestions', async () => {
    const { el } = await mount(ready(), { pathname: '/dashboard' })
    expect(el.textContent).toContain('Preguntale a Warren')
    expect(el.textContent).toContain('Solo lectura: no opero por vos')
    expect(el.textContent).toContain('Para esta página · Resumen')
    expect(chips(el)).toEqual(['¿Cómo viene mi cartera hoy?', '¿Qué posición pesa más?', 'Avisame si GGAL cae 5%'])
  })

  it('lists the previous chats in the empty state and opens one', async () => {
    const { el } = await mount(ready(), { pathname: '/dashboard' })
    expect(el.textContent).not.toContain('Chats anteriores')
    const withChats = await mount((url) => url === '/api/ai/chats' ? json({ chats: [{ id: 'c1', title: 'Alerta de GGAL', updatedAt: '2026-12-01T10:00:00Z' }] }) : url === '/api/ai/settings' ? json({ providers: [], settings }) : json({}))
    expect(withChats.el.textContent).toContain('Chats anteriores')
    expect(withChats.button('Alerta de GGAL')).toBeTruthy()
  })

  it.each([
    ['/activo/BCBA%3AGGAL', '¿Cómo viene GGAL en mi cartera?'],
    ['/trading', '¿Qué alertas tengo cerca de este precio?'],
    ['/history', '¿Cuánto compré este mes?'],
    ['/ons/mi-cartera', '¿Cómo viene mi cartera hoy?'],
    ['/ons/ARYPF0000012', '¿Cómo viene esta ON?'],
  ])('on %s the first suggestion is "%s"', async (pathname, first) => {
    const { el } = await mount(ready(), { pathname })
    expect(chips(el)[0]).toBe(first)
  })

  it('the asset page and the chart name their ticker in the other suggestions', async () => {
    const asset = await mount(ready(), { pathname: '/activo/BCBA%3AGGAL' })
    expect(chips(asset.el)).toContain('Avisame si GGAL cae 5%')
    document.body.innerHTML = ''
    const chart = await mount(ready(), { pathname: '/trading' })
    expect(chips(chart.el)).toContain('¿Cómo viene BTCUSDT en mi cartera?')
  })

  it('clicking a suggestion sends its text and takes the empty state away', async () => {
    const { el, calls, click } = await mount(reply, { pathname: '/dashboard' })
    await click('¿Qué posición pesa más?')
    expect(chatCall(calls)[0].body).toEqual({ message: '¿Qué posición pesa más?', context: { path: '/dashboard' } })
    expect(el.textContent).not.toContain('Preguntale a Warren')
    expect(el.querySelector('[data-role="user"]')!.textContent).toContain('¿Qué posición pesa más?')
  })

  it('after an answer the chips move under the conversation as "Para esta página"', async () => {
    const { el, send } = await mount(reply, { pathname: '/dashboard' })
    await send('hola')
    expect(el.querySelector('[aria-label="Sugerencias"]')).not.toBeNull()
    expect(el.textContent).toContain('Para esta página')
  })

  it('offers none while an answer is streaming', async () => {
    const live = liveStream()
    const { el, send } = await mount(ready((url) => url === '/api/ai/chat' ? live.response : json({})))
    await send('hola')
    expect(el.querySelector('[aria-label="Sugerencias"]')).toBeNull()
    await live.close()
  })
})

describe('AssistantPanel: context', () => {
  const reply = ready((url) => url === '/api/ai/chat' ? new Response(sse({ type: 'done' })) : json({}))

  it('sends the path and the decoded ticker on the asset page, and no chart symbol', async () => {
    const { calls, send } = await mount(reply, { pathname: '/activo/BCBA%3AGGAL' })
    await send('hola')
    expect(chatCall(calls)[0].body).toEqual({ message: 'hola', context: { path: '/activo/BCBA%3AGGAL', ticker: 'BCBA:GGAL' } })
  })

  it('sends the ISIN as the open ticker on an ON page', async () => {
    const { calls, send } = await mount(reply, { pathname: '/ons/arypf0000012' })
    await send('hola')
    expect(chatCall(calls)[0].body).toEqual({ message: 'hola', context: { path: '/ons/arypf0000012', ticker: 'ARYPF0000012' } })
  })

  it('does not take another /ons page for an ON', async () => {
    const { calls, send } = await mount(reply, { pathname: '/ons/mi-cartera' })
    await send('hola')
    expect(chatCall(calls)[0].body).toEqual({ message: 'hola', context: { path: '/ons/mi-cartera' } })
  })

  it.each([
    ['get_fundamentals', 'Leyendo el balance…'],
    ['get_on_details', 'Leyendo la ON…'],
    ['get_performance', 'Revisando tu rendimiento…'],
    ['get_ar_context', 'Leyendo el contexto argentino…'],
    ['get_news', 'Leyendo las noticias…'],
  ])('says what %s is doing: "%s"', async (name, status) => {
    const live = liveStream()
    const { el, send } = await mount(ready((url) => url === '/api/ai/chat' ? live.response : json({})))
    await send('cómo viene')
    await live.push(sse({ type: 'tool', name }))
    expect(el.textContent).toContain(status)
    await live.push(sse({ type: 'done' }))
    await live.close()
  })

  it('sends the chart symbol only on /trading', async () => {
    const trading = await mount(reply, { pathname: '/trading' })
    await trading.send('qué ves')
    expect(chatCall(trading.calls)[0].body).toEqual({ message: 'qué ves', context: { path: '/trading', chartSymbol: 'BTCUSDT' } })
    document.body.innerHTML = ''

    const other = await mount(reply, { pathname: '/dashboard' })
    await other.send('hola')
    expect(chatCall(other.calls)[0].body).toEqual({ message: 'hola', context: { path: '/dashboard' } })
  })

  it('sends the trimmed message, with the chat id once the server named it', async () => {
    const { calls, send } = await mount(ready((url) => url === '/api/ai/chat'
      ? new Response(sse({ type: 'chat', chatId: 'c1', title: 'hola' }, { type: 'done' })) : json({})))
    await send('  hola  ')
    await send('otra')
    expect(chatCall(calls).map(c => c.body)).toEqual([
      { message: 'hola', context: { path: '/dashboard' } },
      { chatId: 'c1', message: 'otra', context: { path: '/dashboard' } },
    ])
  })
})

describe('AssistantPanel: input', () => {
  const reply = ready((url) => url === '/api/ai/chat' ? new Response(sse({ type: 'done' })) : json({}))

  it('Enter sends, Shift+Enter does not', async () => {
    const { calls, type, key, input } = await mount(reply)
    await type('hola')
    await key('Enter', true)
    expect(chatCall(calls)).toHaveLength(0)
    await key('Enter')
    expect(chatCall(calls)).toHaveLength(1)
    expect(input().value).toBe('')
  })

  it('keeps the 4000-character limit, shows the counter only near it and does not send an empty message', async () => {
    const { el, type, click, calls, input } = await mount(reply)
    expect(input().maxLength).toBe(4000)
    expect(el.textContent).not.toContain('/4000')
    await type('abc')
    expect(el.textContent).not.toContain('/4000')
    await type('a'.repeat(3600))
    expect(el.textContent).toContain('3600/4000')
    expect(input().getAttribute('aria-describedby')).toBe('assistant-count')
    await type('   ')
    expect(el.textContent).not.toContain('/4000')
    await click('Enviar')
    expect(chatCall(calls)).toHaveLength(0)
  })

  it('sends with an icon button named Enviar, and Detener while streaming replaces it', async () => {
    const live = liveStream()
    const { el, send, button } = await mount(ready((url) => url === '/api/ai/chat' ? live.response : json({})))
    const enviar = button('Enviar')!
    expect(enviar.textContent).toBe('')
    expect(enviar.querySelector('svg')).not.toBeNull()
    expect(enviar.disabled).toBe(true)
    await send('hola')
    expect(button('Enviar')).toBeUndefined()
    expect(button('Detener')!.textContent).toBe('Detener')
    expect(el.querySelector('[role="status"].sr-only')!.textContent).toMatch(/Pensando|Respondiendo/)
    await live.close()
  })
})

describe('AssistantPanel: streaming', () => {
  it('renders the answer as it arrives, keeps line breaks, and finishes on done', async () => {
    const live = liveStream()
    const { el, send, button } = await mount(ready((url) => url === '/api/ai/chat' ? live.response : json({})))
    await send('hola')
    expect(el.textContent).toContain('hola')
    expect(button('Detener')).toBeTruthy()

    await live.push(sse({ type: 'chat', chatId: 'c1', title: 'hola' }))
    await live.push('data: {"type":"text","te')
    await live.push('xt":"Tenés 3\\nposiciones"}\n\n')
    const bubble = [...el.querySelectorAll('[data-role="assistant"]')].at(-1)!
    // RichText turns a line break into <br>, which has no text.
    expect(bubble.textContent).toContain('Tenés 3posiciones')
    expect(bubble.querySelector('br')).not.toBeNull()

    await live.push(sse({ type: 'text', text: ' en total.' }))
    expect(bubble.textContent).toContain('Tenés 3posiciones en total.')
    expect(button('Detener')).toBeTruthy()

    await live.push(sse({ type: 'done' }))
    await live.close()
    expect(button('Detener')).toBeUndefined()
    expect(button('Enviar')).toBeTruthy()
    expect(bubble.textContent).toContain('Tenés 3posiciones en total.')
  })

  it('renders the answer with RichText: bold and lists, never a link', async () => {
    const { el, send } = await mount(ready((url) => url === '/api/ai/chat'
      ? new Response(sse({ type: 'text', text: 'Tu cartera vale **USD 12.480,35**:\n\n- NVDA +3,1 %\n- YPF −1,8 % [web](https://x.test)' }, { type: 'done' })) : json({})))
    await send('hola')
    const bot = lastBot(el)
    expect(bot.querySelector('strong')!.textContent).toBe('USD 12.480,35')
    expect(bot.querySelectorAll('li')).toHaveLength(2)
    expect(bot.querySelector('a')).toBeNull()
    expect([...bot.querySelectorAll('span')].find(s => s.textContent === '+3,1 %')!.className).toContain('text-ok')
  })

  it('puts the user bubble on the right and heads the answer with the mark, "Warren" and the time', async () => {
    const { el, send } = await mount(ready((url) => url === '/api/ai/chat' ? new Response(sse({ type: 'text', text: 'Hola.' }, { type: 'done' })) : json({})))
    await send('hola')
    expect(el.querySelector('[data-role="user"]')!.className).toContain('justify-items-end')
    const bot = lastBot(el)
    expect(bot.querySelector('[data-mark]')).not.toBeNull()
    expect(bot.querySelector('header')!.textContent).toMatch(/^Warren\d{2}:\d{2}$/)
  })

  it('lists the tool steps with a check, label, detail and the time each took, a spinner on the running one', async () => {
    let t = 10_000
    vi.spyOn(Date, 'now').mockImplementation(() => t)
    const live = liveStream()
    const { el, send } = await mount(ready((url) => url === '/api/ai/chat' ? live.response : json({})))
    await send('cómo voy')
    const steps = () => [...el.querySelectorAll<HTMLElement>('ol[aria-label="Actividad del asistente"] > li')]

    await live.push(sse({ type: 'tool', name: 'get_portfolio' }))
    expect(steps()).toHaveLength(1)
    expect(steps()[0].dataset.state).toBe('running')
    expect(steps()[0].querySelector('svg.animate-spin')).not.toBeNull()
    expect(steps()[0].textContent).toContain('Consultando tu cartera…')

    t += 400
    await live.push(sse({ type: 'tool', name: 'get_quotes' }))
    expect(steps()[0].dataset.state).toBe('done')
    expect(steps()[0].querySelector('svg.animate-spin')).toBeNull()
    expect(steps()[0].textContent).toBe('Consultando tu cartera0,4 s') // the portfolio is the user's own: no detail, no cards
    t += 900
    await live.push(sse({ type: 'data', kind: 'quotes', source: SOURCE, items: [quote('GGAL', 0.024), quote('YPF', -0.018)] }))
    expect(steps().map(s => s.textContent)).toEqual([
      'Consultando tu cartera0,4 s',
      'Consultando cotizaciones· GGAL, YPF0,9 s',
    ])

    await live.push(sse({ type: 'text', text: 'Listo.' }))
    expect(steps().every(s => s.dataset.state === 'done')).toBe(true)
    await live.push(sse({ type: 'done' }))
    await live.close()
    vi.restoreAllMocks()
  })

  describe('Fuentes (S7: only external data, collapsed)', () => {
    const quotes = (items: unknown[], extra: object = {}) => ({ type: 'data', kind: 'quotes', source: SOURCE, items, ...extra })
    const run = (...events: unknown[]) => mount(ready((url) => url === '/api/ai/chat' ? new Response(sse(...events, { type: 'text', text: 'Mirá.' }, { type: 'done' })) : json({})))
    const disclosure = (el: HTMLElement) => lastBot(el).querySelector<HTMLButtonElement>('button[aria-expanded]')!
    const tone = (card: Element, text: string) => [...card.querySelectorAll('span')].find(s => s.textContent === text)?.className ?? ''

    it('shows no position cards and no "Datos usados" for the user\'s own data, even if a positions block arrives', async () => {
      const { el, send } = await run({ type: 'tool', name: 'get_portfolio' }, { type: 'data', kind: 'positions', items: [position] })
      await send('hola')
      const bot = lastBot(el)
      expect(bot.querySelector('article')).toBeNull()
      expect(bot.querySelector('h4')).toBeNull()
      expect(bot.querySelector('button[aria-expanded]')).toBeNull()
      expect(bot.textContent).not.toContain('Fuentes')
    })

    it('puts a collapsed "Fuentes · Yahoo Finance · cotizaciones de hace N min" button under the answer, age from the oldest quote', async () => {
      const { el, send } = await run({ type: 'tool', name: 'get_quotes' }, quotes([quote('GGAL', 0.024, ago(2)), quote('YPF', -0.018, ago(10))]))
      await send('hola')
      const b = disclosure(el)
      expect(b.textContent).toBe('Fuentes · Yahoo Finance · cotizaciones de hace 10 min')
      expect(b.getAttribute('aria-expanded')).toBe('false')
      expect(lastBot(el).querySelector('article')).toBeNull()
      expect(lastBot(el).querySelector('h4')).toBeNull()
      expect(b.className).toContain('max-[819px]:min-h-11')
      expect(lastBot(el).textContent).toMatch(/Mirá\.Fuentes/) // under the answer
    })

    it('expands to the quote cards (aria-controls) and collapses again', async () => {
      const { el, send } = await run(quotes([quote('GGAL', 0.024), quote('YPF', -0.018)]))
      await send('hola')
      await act(async () => { disclosure(el).click() })
      const b = disclosure(el)
      expect(b.getAttribute('aria-expanded')).toBe('true')
      const region = document.getElementById(b.getAttribute('aria-controls')!)!
      expect(region.querySelectorAll('article')).toHaveLength(2)
      const ggal = region.querySelector('article[aria-label="Cotización GGAL"]')!
      expect(ggal.textContent).toMatch(/USD\s7\.340,00/)
      expect(ggal.textContent).toContain('hace 2 min')
      expect(tone(ggal, '+2,4 %')).toContain('text-ok')
      expect(tone(region.querySelector('article[aria-label="Cotización YPF"]')!, '−1,8 %')).toContain('text-danger')
      await act(async () => { disclosure(el).click() })
      expect(disclosure(el).getAttribute('aria-expanded')).toBe('false')
      expect(lastBot(el).querySelector('article')).toBeNull()
    })

    it('merges several quote blocks of one answer into one disclosure, with the oldest age', async () => {
      const { el, send } = await run(quotes([quote('GGAL', 0.024, ago(3))]), quotes([quote('AAPL', 0.01, ago(30))]))
      await send('hola')
      expect(lastBot(el).querySelectorAll('button[aria-expanded]')).toHaveLength(1)
      expect(disclosure(el).textContent).toBe('Fuentes · Yahoo Finance · cotizaciones de hace 30 min')
      await act(async () => { disclosure(el).click() })
      expect(lastBot(el).querySelectorAll('article')).toHaveLength(2)
    })

    it('without any quote time the line names the source only; dashes for what a card lacks, never a zero', async () => {
      const { el, send } = await run(quotes([quote('ABC', null, null)]))
      await send('hola')
      expect(disclosure(el).textContent).toBe('Fuentes · Yahoo Finance')
      await act(async () => { disclosure(el).click() })
      expect(lastBot(el).querySelector('article[aria-label="Cotización ABC"]')!.textContent).toContain('—')
    })

    it('folds a long list of cards behind "Ver todas"', async () => {
      const { el, send, click } = await run(quotes(Array.from({ length: 8 }, (_, i) => quote(`T${i}`, 0.01))))
      await send('hola')
      await act(async () => { disclosure(el).click() })
      expect(lastBot(el).querySelectorAll('article')).toHaveLength(6)
      await click('Ver todas (8)')
      expect(lastBot(el).querySelectorAll('article')).toHaveLength(8)
    })

    it('never renders the source or the cards\' text as markup', async () => {
      const { el, send } = await run(quotes([quote('<img src=x onerror=alert(1)>', 0.01)], { source: '<b>Y</b>' }))
      await send('hola')
      await act(async () => { disclosure(el).click() })
      expect(el.querySelector('img')).toBeNull()
      expect(el.querySelector('b:not(.font-semibold)')).toBeNull()
      expect(lastBot(el).textContent).toContain('<img src=x onerror=alert(1)>')
      expect(disclosure(el).textContent).toContain('<b>Y</b>')
    })
  })

  it('a retract event replaces the streamed answer with its message, then done unlocks the input', async () => {
    const live = liveStream()
    const { el, send, button } = await mount(ready((url) => url === '/api/ai/chat' ? live.response : json({})))
    await send('escribime un snake')
    await live.push(sse({ type: 'chat', chatId: 'c1', title: 't' }, { type: 'text', text: 'Acá va: <div>' }))
    const bubble = [...el.querySelectorAll('[data-role="assistant"]')].at(-1)!
    expect(bubble.textContent).toContain('Acá va: <div>')

    await live.push(sse({ type: 'retract', message: 'Retiré esta respuesta porque no cumplía las reglas del asistente.' }))
    // The retraction is a warn notice, not an answer and not an error.
    const notice = bubble.querySelector('[data-notice="retract"]')!
    expect(notice.getAttribute('role')).toBe('status')
    expect(notice.className).toContain('bg-warn-soft')
    expect(notice.textContent).toContain('Respuesta retirada')
    expect(notice.textContent).toContain('Retiré esta respuesta porque no cumplía las reglas del asistente.')
    expect(bubble.textContent).not.toContain('<div>')
    expect(bubble.querySelector('[role="alert"]')).toBeNull()

    await live.push(sse({ type: 'done' }))
    await live.close()
    expect(button('Enviar')).toBeTruthy()
    expect(button('Detener')).toBeUndefined()
    expect(bubble.querySelectorAll('[data-notice]')).toHaveLength(1)
    expect(bubble.textContent).not.toContain('<div>')
  })

  it('a retract in a later step keeps the earlier steps\' text and replaces only the violating step\'s', async () => {
    const RETRACTION = 'Retiré esta respuesta porque no cumplía las reglas del asistente. Solo puedo ayudarte con tu cartera, Warren, los mercados y las inversiones.'
    const { el, send, button } = await mount(ready((url) => url === '/api/ai/chat'
      ? new Response(sse(
        { type: 'text', text: 'Busco tus datos.' },
        { type: 'tool', name: 'get_portfolio' },
        { type: 'text', text: '```html' },
        { type: 'retract', message: RETRACTION },
        { type: 'done' },
      ))
      : json({})))
    await send('escribime un snake')
    const bubble = [...el.querySelectorAll('[data-role="assistant"]')].at(-1)!
    expect(bubble.querySelector('p')!.textContent).toBe('Busco tus datos.')
    expect(bubble.querySelector('[data-notice="retract"]')!.textContent).toContain(RETRACTION)
    expect(bubble.textContent).not.toContain('```')
    expect(button('Enviar')).toBeTruthy()
  })

  it('a retract in a later step with text before the tool and none after still keeps the earlier text', async () => {
    const { el, send } = await mount(ready((url) => url === '/api/ai/chat'
      ? new Response(sse({ type: 'text', text: 'Miro.' }, { type: 'tool', name: 'get_quotes' }, { type: 'tool', name: 'get_portfolio' }, { type: 'retract', message: 'Retirada.' }, { type: 'done' }))
      : json({})))
    await send('hola')
    const bot = lastBot(el)
    expect(bot.querySelector('p')!.textContent).toBe('Miro.')
    expect(bot.querySelector('[data-notice="retract"]')!.textContent).toContain('Retirada.')
  })

  it('a retract with no text streamed before still shows the message', async () => {
    const { el, send } = await mount(ready((url) => url === '/api/ai/chat' ? new Response(sse({ type: 'retract', message: 'Retirada.' }, { type: 'done' })) : json({})))
    await send('hola')
    const bot = lastBot(el)
    expect(bot.querySelector('[data-notice="retract"]')!.textContent).toContain('Retirada.')
    expect(bot.querySelector('p')).toBeNull() // nothing of the answer is left
  })

  it('shows the running tool status, which becomes a finished step when the text starts', async () => {
    const live = liveStream()
    const { el, send } = await mount(ready((url) => url === '/api/ai/chat' ? live.response : json({})))
    await send('cómo voy')
    await live.push(sse({ type: 'tool', name: 'get_portfolio' }))
    expect(el.textContent).toContain('Consultando tu cartera…')
    await live.push(sse({ type: 'text', text: 'Vas bien.' }))
    expect(el.textContent).not.toContain('Consultando tu cartera…')
    expect(el.textContent).toContain('Consultando tu cartera')
    await live.push(sse({ type: 'done' }))
    await live.close()
  })

  it('announces the status to assistive technology without reading the answer as it streams', async () => {
    const live = liveStream()
    const { el, send } = await mount(ready((url) => url === '/api/ai/chat' ? live.response : json({})))
    const status = () => el.querySelector('[role="status"].sr-only')!
    await send('cómo voy')
    await live.push(sse({ type: 'tool', name: 'get_portfolio' }))
    expect(status().getAttribute('aria-live')).toBe('polite')
    expect(status().textContent).toBe('Consultando tu cartera…')
    await live.push(sse({ type: 'text', text: 'Vas bien.' }))
    expect(status().textContent).toBe('Respondiendo…')
    expect(el.querySelector('[role="log"]')!.getAttribute('aria-live')).toBe('off')
    await live.push(sse({ type: 'done' }))
    await live.close()
    expect(status().textContent).toBe('Respuesta lista.')
  })

  it('falls back to a generic status for an unknown tool', async () => {
    const live = liveStream()
    const { el, send } = await mount(ready((url) => url === '/api/ai/chat' ? live.response : json({})))
    await send('x')
    await live.push(sse({ type: 'tool', name: 'something_new' }))
    expect(el.textContent).toContain('Consultando tus datos…')
    await live.close()
  })

  it('shows an alert proposal card, pending, nothing created', async () => {
    const { el, calls, send } = await mount(ready((url) => url === '/api/ai/chat'
      ? new Response(sse({ type: 'chat', chatId: 'c1', title: 't' }, { type: 'text', text: 'Armé esta alerta.' }, { type: 'alert_proposal', proposalId: 'call_1', alert }, { type: 'done' })) : json({})))
    await send('avisame si GGAL cae')
    const card = el.querySelector('[aria-label="Propuesta de alerta para GGAL"]')!
    expect(card).not.toBeNull()
    expect([...card.querySelectorAll('button')].map(b => b.textContent)).toEqual(['Cancelar', 'Crear alerta'])
    expect(calls.some(c => c.url === '/api/price-alerts')).toBe(false)
  })

  // odd/tasks/ai-experience.md S18 (T10b): the note proposal, from the stream and from a reopened chat.
  it('shows a note proposal card, pending: "¿Querés que recuerde esto?" with "No" and "Recordar", and stores nothing until the click', async () => {
    const note = { text: 'Necesito cobrar una renta todos los meses' }
    const { el, calls, send } = await mount(ready((url) => url === '/api/ai/chat'
      ? new Response(sse({ type: 'chat', chatId: 'c1', title: 't' }, { type: 'tool', name: 'propose_profile_note' }, { type: 'note_proposal', proposalId: 'call_9', note }, { type: 'text', text: 'Te lo propuse.' }, { type: 'done' })) : json({})))
    await send('necesito cobrar una renta todos los meses')
    const card = el.querySelector('[aria-label="Propuesta de nota para tu perfil"]')!
    expect(card).not.toBeNull()
    expect(card.textContent).toContain('¿Querés que recuerde esto?')
    expect(card.textContent).toContain(note.text)
    expect([...card.querySelectorAll('button')].map(b => b.textContent)).toEqual(['No', 'Recordar'])
    expect(el.textContent).toContain('Armando una nota') // the step, finished
    expect(calls.some(c => c.url.startsWith('/api/ai/profile'))).toBe(false)
    expect(el.querySelector('[aria-label^="Propuesta de alerta"]')).toBeNull()
  })

  it('"Recordar" in the panel claims it in this chat and stores the note', async () => {
    const note = { text: 'Prefiero no tocar cripto' }
    const { el, calls, send, click } = await mount(ready((url, init) => {
      if (url === '/api/ai/chat') return new Response(sse({ type: 'chat', chatId: 'c7', title: 't' }, { type: 'note_proposal', proposalId: 'call_9', note }, { type: 'done' }))
      if (url === '/api/ai/profile/notes') return json({ notes: [] })
      return init?.method === 'PATCH' ? new Response(null, { status: 204 }) : json({})
    }))
    await send('no quiero cripto')
    await click('Recordar')
    expect(calls.filter(c => c.method === 'PATCH').map(c => `${c.url} ${JSON.stringify(c.body)}`)).toEqual([
      `/api/ai/chats/c7/proposals/call_9 ${JSON.stringify({ status: 'created' })}`,
      `/api/ai/profile/notes ${JSON.stringify({ text: note.text })}`,
    ])
    expect(el.textContent).toContain('Anotado en tu perfil')
  })

  it('shows the refusal as a neutral notice with suggestions, not as an answer or an error', async () => {
    const { el, send } = await mount(ready((url) => url === '/api/ai/chat' ? new Response(sse({ type: 'text', text: REFUSAL }, { type: 'done' })) : json({})))
    await send('¿quién gana el domingo?')
    const notice = lastBot(el).querySelector('[data-notice="refusal"]')!
    expect(notice.getAttribute('role')).toBe('status')
    expect(notice.className).toContain('bg-neutral-soft')
    expect(notice.textContent).toBe(REFUSAL)
    expect(lastBot(el).querySelector('p')).toBeNull()
    expect(el.querySelector('[role="alert"]')).toBeNull()
    expect(el.querySelector('[aria-label="Sugerencias"]')).not.toBeNull()
  })

  it('sets the advice notice apart from the answer as a quiet footnote', async () => {
    const { el, send } = await mount(ready((url) => url === '/api/ai/chat'
      ? new Response(sse({ type: 'text', text: 'Reducir o mantener son lecturas razonables.' }, { type: 'text', text: `\n\n${ADVICE_NOTICE}` }, { type: 'done' })) : json({})))
    await send('¿vendo YPF?')
    const bot = lastBot(el)
    const note = bot.querySelector('[data-notice="advice"]')!
    expect(note.textContent).toBe(ADVICE_NOTICE)
    expect(note.className).toContain('text-ink-3')
    expect(note.className).not.toContain('bg-')
    expect(bot.querySelector('p')!.textContent).toBe('Reducir o mantener son lecturas razonables.')
    expect(bot.querySelector('p')!.textContent).not.toContain('asesoramiento')
    expect(el.querySelector('[role="alert"]')).toBeNull()
  })

  it('shows an error under the partial answer with Reintentar, which asks the same question again', async () => {
    let n = 0
    const { el, calls, send, click } = await mount(ready((url) => {
      if (url !== '/api/ai/chat') return json({})
      return n++ === 0 ? new Response(sse({ type: 'text', text: 'Parc' }, { type: 'error', message: 'El proveedor respondió con un error.' })) : new Response(sse({ type: 'text', text: 'Ahora sí.' }, { type: 'done' }))
    }))
    await send('hola')
    const alertEl = el.querySelector('[role="alert"]')!
    expect(alertEl.textContent).toContain('No se pudo responder')
    expect(alertEl.textContent).toContain('El proveedor respondió con un error.')
    expect(el.querySelector('[data-notice="error"]')).toBe(alertEl)
    await click('Reintentar')
    expect(chatCall(calls).map(c => (c.body as { message: string }).message)).toEqual(['hola', 'hola'])
    expect(el.querySelectorAll('[data-role="user"]')).toHaveLength(1)
    expect(lastBot(el).textContent).toContain('Ahora sí.')
    expect(el.querySelector('[role="alert"]')).toBeNull()
  })

  it('shows the message of an error event and unlocks the input', async () => {
    const { el, send, button } = await mount(ready((url) => url === '/api/ai/chat'
      ? new Response(sse({ type: 'text', text: 'Parc' }, { type: 'error', message: 'El proveedor respondió con un error.' })) : json({})))
    await send('hola')
    expect(el.querySelector('[role="alert"]')?.textContent).toContain('El proveedor respondió con un error.')
    expect(el.textContent).toContain('Parc')
    expect(button('Enviar')).toBeTruthy()
  })

  it('says so when the stream ends without finishing', async () => {
    const { el, send } = await mount(ready((url) => url === '/api/ai/chat' ? new Response(sse({ type: 'text', text: 'Hol' })) : json({})))
    await send('hola')
    expect(el.querySelector('[role="alert"]')?.textContent).toMatch(/se cortó/i)
  })

  it('"Detener" aborts the request and keeps what arrived', async () => {
    const live = liveStream()
    // A real fetch rejects the body reader when its signal aborts.
    const { el, calls, send, click, button } = await mount(ready((url, init) => {
      if (url !== '/api/ai/chat') return json({})
      init?.signal?.addEventListener('abort', live.error)
      return live.response
    }))
    await send('hola')
    await live.push(sse({ type: 'text', text: 'Un poco' }))
    await click('Detener')
    expect(chatCall(calls)[0].signal!.aborted).toBe(true)
    expect(el.textContent).toContain('Un poco')
    expect(el.querySelector('[role="alert"]')).toBeNull()
    expect(button('Enviar')).toBeTruthy()
  })
})

describe('AssistantPanel: reopened chats', () => {
  const chats = [{ id: 'c1', title: 'Cómo voy', updatedAt: '2026-12-01T10:00:00Z' }]
  const open = async (messages: unknown[]) => {
    const m = await mount((url, init) => {
      if (url === '/api/ai/settings') return json({ providers: [], settings })
      if (url === '/api/ai/chats') return json({ chats })
      if (url === '/api/ai/chats/c1' && init?.method === 'GET') return json({ chat: chats[0], messages })
      throw new Error(`unexpected fetch ${url}`)
    })
    await m.click('Chats')
    await m.click('Cómo voy')
    return m
  }

  it('shows the stored sources collapsed, and the quote cards once expanded; a stored positions block shows nothing', async () => {
    const { el } = await open([
      { id: 'm1', role: 'user', text: 'cómo voy' },
      { id: 'm2', role: 'assistant', text: 'Vas bien.', data: [{ kind: 'positions', items: [position] }, { kind: 'quotes', source: SOURCE, items: [quote('GGAL', 0.024, ago(5))] }] },
    ])
    const bot = lastBot(el)
    expect(bot.querySelector('h4')).toBeNull()
    expect(bot.querySelector('article')).toBeNull()
    const b = bot.querySelector<HTMLButtonElement>('button[aria-expanded]')!
    expect(b.textContent).toBe('Fuentes · Yahoo Finance · cotizaciones de hace 5 min')
    expect(b.getAttribute('aria-expanded')).toBe('false')
    await act(async () => { b.click() })
    expect(bot.querySelectorAll('article[aria-label^="Cotización"]')).toHaveLength(1)
  })

  it('shows a stored refusal, retraction and advice notice in their own states', async () => {
    const { el } = await open([
      { id: 'm1', role: 'user', text: 'a' }, { id: 'm2', role: 'assistant', text: REFUSAL },
      { id: 'm3', role: 'user', text: 'b' }, { id: 'm4', role: 'assistant', text: RETRACTION },
      { id: 'm5', role: 'user', text: 'c' }, { id: 'm6', role: 'assistant', text: `Opinión.\n\n${ADVICE_NOTICE}` },
    ])
    const bots = [...el.querySelectorAll<HTMLElement>('[data-role="assistant"]')]
    expect(bots[0].querySelector('[data-notice="refusal"]')!.textContent).toBe(REFUSAL)
    expect(bots[1].querySelector('[data-notice="retract"]')!.textContent).toContain(RETRACTION)
    expect(bots[2].querySelector('[data-notice="advice"]')!.textContent).toBe(ADVICE_NOTICE)
    expect(bots[2].querySelector('p')!.textContent).toBe('Opinión.')
  })

  it('has no time to show for a stored message, only the name', async () => {
    const { el } = await open([{ id: 'm1', role: 'user', text: 'a' }, { id: 'm2', role: 'assistant', text: 'Hola.' }])
    expect(lastBot(el).querySelector('header')!.textContent).toBe('Warren')
  })
})

describe('AssistantPanel: errors before the stream', () => {
  it.each([
    [400, 'El mensaje debe tener entre 1 y 4000 caracteres.'],
    [404, 'No encontramos ese chat.'],
    [429, 'Demasiados pedidos. Probá de nuevo en un momento.'],
    [503, 'El asistente no está configurado.'],
  ])('shows the error text of a %i and gives the message back', async (status, error) => {
    const { el, send, input } = await mount(ready((url) => url === '/api/ai/chat' ? json({ error }, status) : json({})))
    await send('mi pregunta')
    expect(el.querySelector('[role="alert"]')?.textContent).toContain(error)
    expect(input().value).toBe('mi pregunta')
  })

  it('a 409 also links to the settings', async () => {
    const { el, send } = await mount(ready((url) => url === '/api/ai/chat' ? json({ error: 'Configurá tu proveedor y API key.' }, 409) : json({})))
    await send('hola')
    const notice = el.querySelector('[role="alert"]')!
    expect(notice.textContent).toContain('Configurá tu proveedor y API key.')
    expect(notice.querySelector('a[href="/asistente"]')).not.toBeNull()
  })

  it('a network failure says it could not connect', async () => {
    const { el, send } = await mount(ready((url) => { if (url === '/api/ai/chat') throw new TypeError('fetch failed'); return json({}) }))
    await send('hola')
    expect(el.querySelector('[role="alert"]')?.textContent).toMatch(/No se pudo conectar/)
  })
})

describe('AssistantPanel: saved chats', () => {
  const chats = [{ id: 'c1', title: 'Cómo voy', updatedAt: '2026-12-01T10:00:00Z' }, { id: 'c2', title: 'Alertas', updatedAt: '2026-11-30T10:00:00Z' }]
  const detail = {
    chat: chats[0],
    messages: [
      { id: 'm1', role: 'user', text: 'avisame si GGAL cae' },
      { id: 'm2', role: 'assistant', text: 'Listo.', proposals: [{ proposalId: 'p1', alert, status: 'created' }, { proposalId: 'p2', alert: { ...alert, ticker: 'MELI', name: 'MELI' }, status: 'cancelled' }] },
    ],
  }
  const withChats = (extra?: Handler): Handler => (url, init) => {
    if (url === '/api/ai/settings') return json({ providers: [], settings })
    if (url === '/api/ai/chats') return json({ chats })
    if (url === '/api/ai/chats/c1' && init?.method === 'GET') return json(detail)
    if (url === '/api/ai/chats/c2' && init?.method === 'DELETE') return new Response(null, { status: 204 })
    return extra ? extra(url, init) : (() => { throw new Error(`unexpected fetch ${url}`) })()
  }

  it('lists the chats newest first and opens one with its resolved proposals and no buttons on them', async () => {
    const { el, click } = await mount(withChats())
    await click('Chats')
    const titles = [...el.querySelectorAll('[data-chat]')].map(r => r.textContent)
    expect(titles[0]).toContain('Cómo voy')
    expect(titles[1]).toContain('Alertas')

    await click('Cómo voy')
    expect(el.querySelector('[data-role="user"]')!.textContent).toContain('avisame si GGAL cae')
    expect(el.textContent).toContain('Listo.')
    expect(el.textContent).toContain('Alerta creada')
    expect(el.textContent).toContain('Propuesta cancelada')
    const cards = el.querySelectorAll('[aria-label^="Propuesta de alerta"]')
    expect(cards).toHaveLength(2)
    cards.forEach(c => expect(c.querySelectorAll('button')).toHaveLength(0))
    expect(el.querySelector('textarea')).not.toBeNull()
  })

  it('opens a chat with its note proposals in their saved state, with no buttons on the resolved ones and the pending one still open', async () => {
    const withNotes = { chat: chats[0], messages: [
      { id: 'm1', role: 'user', text: 'necesito una renta' },
      { id: 'm2', role: 'assistant', text: 'Listo.', noteProposals: [
        { proposalId: 'n1', note: { text: 'Necesita cobrar una renta' }, status: 'created' },
        { proposalId: 'n2', note: { text: 'Evita la cripto' }, status: 'cancelled' },
        { proposalId: 'n3', note: { text: 'Plazo de 10 años' }, status: 'pending' },
      ] },
    ] }
    const { el, click } = await mount((url, init) => {
      if (url === '/api/ai/settings') return json({ providers: [], settings })
      if (url === '/api/ai/chats') return json({ chats })
      if (url === '/api/ai/chats/c1' && init?.method === 'GET') return json(withNotes)
      throw new Error(`unexpected fetch ${url}`)
    })
    await click('Chats')
    await click('Cómo voy')
    const cards = [...el.querySelectorAll('[aria-label="Propuesta de nota para tu perfil"]')]
    expect(cards).toHaveLength(3)
    expect(cards.map(c => c.querySelectorAll('button').length)).toEqual([0, 0, 2])
    expect(cards[0].textContent).toContain('Anotado en tu perfil')
    expect(cards[1].textContent).toContain('No lo voy a recordar.')
    expect(cards[2].textContent).toContain('Plazo de 10 años')
  })

  it('continues an opened chat with its id', async () => {
    const { calls, click, send } = await mount(withChats((url) => url === '/api/ai/chat' ? new Response(sse({ type: 'done' })) : json({})))
    await click('Chats')
    await click('Cómo voy')
    await send('y ahora?')
    expect(chatCall(calls)[0].body).toMatchObject({ chatId: 'c1', message: 'y ahora?' })
  })

  it('deletes a chat after an inline confirmation and drops it from the list', async () => {
    const { el, calls, click } = await mount(withChats())
    await click('Chats')
    await click('Borrar chat Alertas')
    expect(calls.some(c => c.method === 'DELETE')).toBe(false)
    await click('Sí, borrar')
    expect(calls.find(c => c.method === 'DELETE')!.url).toBe('/api/ai/chats/c2')
    expect([...el.querySelectorAll('[data-chat]')].map(r => r.textContent).join()).not.toContain('Alertas')
  })

  it('"Nuevo chat" starts clean: the next message carries no chat id', async () => {
    const { el, calls, click, send } = await mount(withChats((url) => url === '/api/ai/chat' ? new Response(sse({ type: 'done' })) : json({})))
    await click('Chats')
    await click('Cómo voy')
    await click('Nuevo chat')
    expect(el.querySelector('[data-role]')).toBeNull()
    await send('hola')
    expect(chatCall(calls)[0].body).not.toHaveProperty('chatId')
  })

  it('shows the not-found message when a chat cannot be opened and stays on the list', async () => {
    const { el, click } = await mount(withChats((url) => url === '/api/ai/chats/c2' ? json({ error: 'No encontramos ese chat.' }, 404) : json({})))
    await click('Chats')
    await click('Alertas')
    expect(el.textContent).toContain('No encontramos ese chat.')
    expect(el.querySelectorAll('[data-chat]')).toHaveLength(2)
  })
})

// odd/tasks/ai-experience.md T6 (S3, S5): askAssistant opens the panel with a question ready to send.
describe('AssistantPanel: askAssistant', () => {
  const answered = (live?: ReturnType<typeof liveStream>): Handler => ready((url, init) => {
    if (url !== '/api/ai/chat') return json({})
    if (live) { init?.signal?.addEventListener('abort', live.error); return live.response }
    return new Response(sse({ type: 'chat', chatId: 'c-new', title: 't' }, { type: 'text', text: 'Respuesta' }, { type: 'done' }))
  })
  const ask = (text: string) => act(async () => { askAssistant(text) })
  afterEach(() => { clearAssistantQuestion(); localStorage.clear() })

  it('opens the panel on this device and sends the question as a user message once ready', async () => {
    const { el, calls } = await mount(answered())
    await ask('¿Cómo viene GGAL en mi cartera?')
    await flush()
    expect(localStorage.getItem('warren-assistant-open')).toBe('1')
    expect(chatCall(calls).map(c => c.body)).toEqual([{ message: '¿Cómo viene GGAL en mi cartera?', context: { path: '/dashboard' } }])
    expect(el.querySelector('[data-role="user"]')!.textContent).toBe('¿Cómo viene GGAL en mi cartera?')
    expect(pendingAssistantQuestion()).toBeNull()
    expect(el.textContent).toContain('Respuesta')
  })

  it('starts a new chat: no chat id, and the previous conversation is gone', async () => {
    const { el, calls, send } = await mount(answered())
    await send('primera')
    await ask('segunda')
    await flush()
    expect(chatCall(calls).map(c => c.body)).toEqual([
      { message: 'primera', context: { path: '/dashboard' } },
      { message: 'segunda', context: { path: '/dashboard' } },
    ])
    expect([...el.querySelectorAll('[data-role="user"]')].map(u => u.textContent)).toEqual(['segunda'])
  })

  it('from the chat list it shows the new conversation', async () => {
    const { el, click } = await mount(answered())
    await click('Chats')
    await ask('desde la lista')
    await flush()
    expect(el.querySelector('[data-role="user"]')!.textContent).toBe('desde la lista')
  })

  it('while the panel has not loaded its settings it waits, then sends once ready', async () => {
    const { calls, render } = await mount(answered(), { open: false })
    await ask('antes de cargar')
    expect(calls).toEqual([])
    expect(pendingAssistantQuestion()).toBe('antes de cargar')
    await render(true)
    await flush()
    expect(chatCall(calls).map(c => (c.body as { message: string }).message)).toEqual(['antes de cargar'])
    expect(pendingAssistantQuestion()).toBeNull()
  })

  it('never aborts a stream in progress: it waits until the answer ends, then sends in a new chat', async () => {
    const live = liveStream()
    const { el, calls, send } = await mount(answered(live))
    await send('larga')
    await live.push(sse({ type: 'chat', chatId: 'c1', title: 't' }, { type: 'text', text: 'Un poco' }))
    await ask('en espera')
    await flush()
    expect(chatCall(calls)).toHaveLength(1)
    expect(chatCall(calls)[0].signal!.aborted).toBe(false)
    expect(el.textContent).toContain('Un poco')
    expect(pendingAssistantQuestion()).toBe('en espera')
    await live.push(sse({ type: 'done' }))
    await live.close()
    await flush()
    expect(chatCall(calls)).toHaveLength(2)
    expect(chatCall(calls)[1].body).toEqual({ message: 'en espera', context: { path: '/dashboard' } })
    expect(chatCall(calls)[0].signal!.aborted).toBe(false)
  })

  it('a second ask before the first is sent replaces it', async () => {
    const live = liveStream()
    const { calls, send } = await mount(answered(live))
    await send('larga')
    await ask('primera pregunta')
    await ask('segunda pregunta')
    expect(pendingAssistantQuestion()).toBe('segunda pregunta')
    await live.push(sse({ type: 'done' }))
    await live.close()
    await flush()
    expect(chatCall(calls).map(c => (c.body as { message: string }).message)).toEqual(['larga', 'segunda pregunta'])
  })

  it('is dropped when the assistant is not set up: the setup state stays and nothing is sent', async () => {
    const { el, calls } = await mount(() => json({ providers: [], settings: null }))
    await ask('sin configurar')
    await flush()
    expect(calls.filter(c => c.url === '/api/ai/chat')).toEqual([])
    expect(pendingAssistantQuestion()).toBeNull()
    expect(el.textContent).toContain('Falta conectar un proveedor de IA')
  })

  it('is dropped when the server is not configured', async () => {
    const { el, calls } = await mount(() => json({ error: 'x' }, 503))
    await ask('sin servidor')
    await flush()
    expect(calls.filter(c => c.url === '/api/ai/chat')).toEqual([])
    expect(pendingAssistantQuestion()).toBeNull()
    expect(el.textContent).toContain('El asistente no está configurado en este servidor.')
  })

  it('is dropped when the settings fail to load: the error shows, and a retry does not resurrect it', async () => {
    let fail = true
    const { el, calls, click } = await mount((url) => {
      if (url === '/api/ai/settings') return fail ? json({ error: 'boom' }, 500) : json({ providers: [], settings })
      return json({ chats: [] })
    })
    await ask('con error')
    await flush()
    expect(pendingAssistantQuestion()).toBeNull()
    expect(el.textContent).toContain('No se pudo cargar el asistente.')
    fail = false
    await click('Reintentar')
    await flush()
    expect(calls.filter(c => c.url === '/api/ai/chat')).toEqual([])
  })
})
