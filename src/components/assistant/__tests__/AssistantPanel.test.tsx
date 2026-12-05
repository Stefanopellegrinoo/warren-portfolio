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
import { useChartStore } from '@/lib/store/chart-store'

;(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true
afterEach(() => { vi.unstubAllGlobals(); document.body.innerHTML = '' })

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
    expect(el.querySelector('textarea')).toBeNull()
    expect(el.querySelector('a[href="/asistente"]')).not.toBeNull()
    expect(el.textContent).toMatch(/API key/)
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

describe('AssistantPanel: context', () => {
  const reply = ready((url) => url === '/api/ai/chat' ? new Response(sse({ type: 'done' })) : json({}))

  it('sends the path and the decoded ticker on the asset page, and no chart symbol', async () => {
    const { calls, send } = await mount(reply, { pathname: '/activo/BCBA%3AGGAL' })
    await send('hola')
    expect(chatCall(calls)[0].body).toEqual({ message: 'hola', context: { path: '/activo/BCBA%3AGGAL', ticker: 'BCBA:GGAL' } })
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

  it('shows the 4000-character limit and does not send an empty message', async () => {
    const { el, type, click, calls, input } = await mount(reply)
    expect(el.textContent).toContain('0/4000')
    expect(input().maxLength).toBe(4000)
    await type('abc')
    expect(el.textContent).toContain('3/4000')
    await type('   ')
    await click('Enviar')
    expect(chatCall(calls)).toHaveLength(0)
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
    expect(bubble.textContent).toContain('Tenés 3\nposiciones')
    expect(bubble.querySelector('.whitespace-pre-wrap')).not.toBeNull()

    await live.push(sse({ type: 'text', text: ' en total.' }))
    expect(bubble.textContent).toContain('Tenés 3\nposiciones en total.')
    expect(button('Detener')).toBeTruthy()

    await live.push(sse({ type: 'done' }))
    await live.close()
    expect(button('Detener')).toBeUndefined()
    expect(button('Enviar')).toBeTruthy()
    expect(bubble.textContent).toContain('Tenés 3\nposiciones en total.')
  })

  it('a retract event replaces the streamed answer with its message, then done unlocks the input', async () => {
    const live = liveStream()
    const { el, send, button } = await mount(ready((url) => url === '/api/ai/chat' ? live.response : json({})))
    await send('escribime un snake')
    await live.push(sse({ type: 'chat', chatId: 'c1', title: 't' }, { type: 'text', text: 'Acá va: <div>' }))
    const bubble = [...el.querySelectorAll('[data-role="assistant"]')].at(-1)!
    expect(bubble.textContent).toContain('Acá va: <div>')

    await live.push(sse({ type: 'retract', message: 'Retiré esta respuesta porque no cumplía las reglas del asistente.' }))
    expect(bubble.textContent).toBe('Retiré esta respuesta porque no cumplía las reglas del asistente.')
    expect(bubble.textContent).not.toContain('<div>')
    expect(bubble.querySelector('[role="alert"]')).toBeNull()

    await live.push(sse({ type: 'done' }))
    await live.close()
    expect(button('Enviar')).toBeTruthy()
    expect(button('Detener')).toBeUndefined()
    expect(bubble.textContent).toBe('Retiré esta respuesta porque no cumplía las reglas del asistente.')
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
    expect(bubble.textContent).toBe('Busco tus datos.\n\n' + RETRACTION)
    expect(bubble.textContent).not.toContain('```')
    expect(button('Enviar')).toBeTruthy()
  })

  it('a retract in a later step with text before the tool and none after still keeps the earlier text', async () => {
    const { el, send } = await mount(ready((url) => url === '/api/ai/chat'
      ? new Response(sse({ type: 'text', text: 'Miro.' }, { type: 'tool', name: 'get_quotes' }, { type: 'tool', name: 'get_portfolio' }, { type: 'retract', message: 'Retirada.' }, { type: 'done' }))
      : json({})))
    await send('hola')
    expect([...el.querySelectorAll('[data-role="assistant"]')].at(-1)!.textContent).toBe('Miro.\n\nRetirada.')
  })

  it('a retract with no text streamed before still shows the message', async () => {
    const { el, send } = await mount(ready((url) => url === '/api/ai/chat' ? new Response(sse({ type: 'retract', message: 'Retirada.' }, { type: 'done' })) : json({})))
    await send('hola')
    expect([...el.querySelectorAll('[data-role="assistant"]')].at(-1)!.textContent).toBe('Retirada.')
  })

  it('shows a subtle tool status that disappears when the text starts', async () => {
    const live = liveStream()
    const { el, send } = await mount(ready((url) => url === '/api/ai/chat' ? live.response : json({})))
    await send('cómo voy')
    await live.push(sse({ type: 'tool', name: 'get_portfolio' }))
    expect(el.textContent).toContain('Consultando tu cartera…')
    await live.push(sse({ type: 'text', text: 'Vas bien.' }))
    expect(el.textContent).not.toContain('Consultando tu cartera…')
    await live.push(sse({ type: 'done' }))
    await live.close()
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
    expect([...card.querySelectorAll('button')].map(b => b.textContent)).toEqual(['Crear alerta', 'Cancelar'])
    expect(calls.some(c => c.url === '/api/price-alerts')).toBe(false)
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
