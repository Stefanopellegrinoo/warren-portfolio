// odd/tasks/ai-assistant.md S1: each user picks a provider and model and saves an API key that never comes back.
import { describe, it, expect, vi, afterEach } from 'vitest'
import { createRoot } from 'react-dom/client'
import { act } from 'react-dom/test-utils'

vi.mock('sonner', () => ({ toast: { success: vi.fn(), error: vi.fn() } }))
import AssistantSettingsPage from '../page'

;(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true
afterEach(() => { vi.unstubAllGlobals(); document.body.innerHTML = '' })

const NOTE = 'OpenCode Go está pensado para agentes de código y OpenCode monitorea el uso.'
const providers = [{ id: 'anthropic', label: 'Claude (Anthropic)' }, { id: 'opencode-go', label: 'OpenCode Go', note: NOTE }]
const saved = { provider: 'anthropic', model: 'claude-x', hasKey: true, updatedAt: '2026-12-01T10:00:00Z' }
const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status })

type Handler = (url: string, init?: RequestInit) => Response | Promise<Response>
const flush = () => act(async () => { await new Promise(r => setTimeout(r, 0)) })

async function mount(handler: Handler) {
  const calls: { url: string; method: string; body: unknown }[] = []
  const fetchMock = vi.fn(async (url: string, init?: RequestInit) => {
    calls.push({ url, method: init?.method ?? 'GET', body: init?.body ? JSON.parse(String(init.body)) : undefined })
    return handler(url, init)
  })
  vi.stubGlobal('fetch', fetchMock)
  const el = document.createElement('div')
  document.body.appendChild(el)
  const root = createRoot(el)
  await act(async () => { root.render(<AssistantSettingsPage />) })
  await flush()
  const button = (name: string) => [...el.querySelectorAll('button')].find(b => (b.getAttribute('aria-label') ?? b.textContent) === name)
  const click = async (name: string) => { await act(async () => { button(name)!.click() }); await flush() }
  const setValue = async (selector: string, value: string, proto: object = HTMLInputElement.prototype) => {
    const node = el.querySelector<HTMLElement>(selector)!
    await act(async () => {
      Object.getOwnPropertyDescriptor(proto, 'value')!.set!.call(node, value)
      node.dispatchEvent(new Event(proto === HTMLSelectElement.prototype ? 'change' : 'input', { bubbles: true }))
    })
  }
  const pick = (selector: string, value: string) => setValue(selector, value, HTMLSelectElement.prototype)
  const save = async () => { await act(async () => { el.querySelector('form')!.requestSubmit() }); await flush() }
  return { el, calls, button, click, setValue, pick, save }
}

const view = (settings: unknown): Handler => (url, init) => {
  if (url === '/api/ai/settings' && (!init?.method || init.method === 'GET')) return json({ providers, settings })
  throw new Error(`unexpected fetch ${url}`)
}

describe('Asistente IA page', () => {
  it('loads the settings: provider, model, and a stored key that is announced but never rendered', async () => {
    const { el, button } = await mount(view(saved))
    expect(el.querySelector('h1')?.textContent).toBe('Asistente IA')
    expect(el.querySelector<HTMLSelectElement>('#ai-provider')!.value).toBe('anthropic')
    expect(el.querySelector<HTMLInputElement>('#ai-model')!.value).toBe('claude-x')
    expect(el.textContent).toContain('API key guardada')
    expect(el.textContent).toMatch(/cifrada/i)
    expect(el.textContent).toMatch(/nunca (se )?vuelve a mostrar|no se vuelve a mostrar|nunca se muestra/i)
    expect(el.querySelector('input[type="password"]')).toBeNull()
    expect(button('Reemplazar')).toBeTruthy()
    expect(el.querySelector('label[for="ai-provider"]')?.textContent).toBe('Proveedor')
  })

  it('shows an empty form with a password field when nothing is saved', async () => {
    const { el } = await mount(view(null))
    const key = el.querySelector<HTMLInputElement>('input[type="password"]')!
    expect(key.id).toBe('ai-key')
    expect(key.autocomplete).toBe('off')
    expect(el.querySelector('label[for="ai-key"]')?.textContent).toBe('API key')
    expect(el.textContent).not.toContain('API key guardada')
    expect(el.textContent).not.toContain('Borrar configuración')
  })

  it('shows the note of the selected provider, OpenCode Go says it is for coding agents', async () => {
    const { el, pick } = await mount(view(null))
    expect(el.textContent).not.toContain('pensado para agentes de código')
    await pick('#ai-provider', 'opencode-go')
    expect(el.textContent).toContain(NOTE)
  })

  it('answers the not-configured server in plain words', async () => {
    const { el } = await mount(() => json({ error: 'El asistente no está configurado.' }, 503))
    expect(el.textContent).toContain('El asistente no está configurado en este servidor.')
    expect(el.querySelector('form')).toBeNull()
  })

  it('"Reemplazar" opens the password field', async () => {
    const { el, click } = await mount(view(saved))
    await click('Reemplazar')
    expect(el.querySelector('input[type="password"]')).not.toBeNull()
  })

  it('loads the models with the stored key (no apiKey sent) and fills a select', async () => {
    const { el, calls, click, pick } = await mount((url, init) => {
      if (url === '/api/ai/models') return json({ models: [{ id: 'm1', name: 'Model One' }, { id: 'claude-x', name: 'Claude X' }] })
      return view(saved)(url, init)
    })
    await click('Cargar modelos')
    expect(calls.find(c => c.url === '/api/ai/models')).toMatchObject({ method: 'POST', body: { provider: 'anthropic' } })
    expect(calls.find(c => c.url === '/api/ai/models')!.body).not.toHaveProperty('apiKey')
    const select = el.querySelector<HTMLSelectElement>('select#ai-model')!
    expect([...select.options].map(o => o.value)).toEqual(['m1', 'claude-x'])
    expect(select.value).toBe('claude-x')
    await pick('#ai-model', 'm1')
    expect(el.querySelector<HTMLSelectElement>('#ai-model')!.value).toBe('m1')
  })

  it('loads the models with the typed key', async () => {
    const { calls, click, setValue } = await mount((url, init) => {
      if (url === '/api/ai/models') return json({ models: [{ id: 'm1', name: 'M1' }] })
      return view(null)(url, init)
    })
    await setValue('#ai-key', '  sk-typed ')
    await click('Cargar modelos')
    expect(calls.find(c => c.url === '/api/ai/models')!.body).toEqual({ provider: 'anthropic', apiKey: 'sk-typed' })
  })

  it('cannot list models without any key', async () => {
    const { button } = await mount(view(null))
    expect(button('Cargar modelos')!.disabled).toBe(true)
  })

  it('shows why the list failed and lets the user type the model id', async () => {
    const { el, click, setValue } = await mount((url, init) => {
      if (url === '/api/ai/models') return json({ error: 'No se pudo obtener la lista de modelos del proveedor.' }, 502)
      return view(saved)(url, init)
    })
    await click('Cargar modelos')
    expect(el.querySelector('[role="alert"]')?.textContent).toContain('No se pudo obtener la lista de modelos del proveedor.')
    expect(el.querySelector('input#ai-model')).not.toBeNull()
    await setValue('#ai-model', 'my-model')
    expect(el.querySelector<HTMLInputElement>('#ai-model')!.value).toBe('my-model')
  })

  it('saves a new key with provider and model, then forgets the typed key', async () => {
    const { el, calls, setValue, pick, save } = await mount((url, init) => {
      if (url === '/api/ai/settings' && init?.method === 'PUT') return json({ providers, settings: { ...saved, provider: 'opencode-go', model: 'glm' } })
      return view(null)(url, init)
    })
    await pick('#ai-provider', 'opencode-go')
    await setValue('#ai-model', 'glm')
    await setValue('#ai-key', 'sk-secret')
    await save()
    expect(calls.find(c => c.method === 'PUT')).toMatchObject({ url: '/api/ai/settings', body: { provider: 'opencode-go', model: 'glm', apiKey: 'sk-secret' } })
    expect(el.textContent).toContain('API key guardada')
    expect(el.textContent).not.toContain('sk-secret')
    expect(el.querySelector('input[type="password"]')).toBeNull()
  })

  it('saves a model change without a key when the provider is the same and a key is stored', async () => {
    const { calls, setValue, save } = await mount((url, init) => {
      if (url === '/api/ai/settings' && init?.method === 'PUT') return json({ providers, settings: { ...saved, model: 'other' } })
      return view(saved)(url, init)
    })
    await setValue('#ai-model', 'other')
    await save()
    const put = calls.find(c => c.method === 'PUT')!
    expect(put.body).toEqual({ provider: 'anthropic', model: 'other' })
  })

  it('requires the key when there is none stored or the provider changes, without calling the server', async () => {
    const first = await mount(view(null))
    await first.setValue('#ai-model', 'm')
    await first.save()
    expect(first.calls.some(c => c.method === 'PUT')).toBe(false)
    expect(first.el.querySelector('[role="alert"]')?.textContent).toContain('Ingresá la API key del proveedor.')
    document.body.innerHTML = ''

    const second = await mount(view(saved))
    await second.pick('#ai-provider', 'opencode-go')
    expect(second.el.querySelector('input[type="password"]')).not.toBeNull()
    await second.save()
    expect(second.calls.some(c => c.method === 'PUT')).toBe(false)
    expect(second.el.querySelector('[role="alert"]')?.textContent).toContain('Ingresá la API key del proveedor.')
  })

  it("shows the server's 400 message as it is", async () => {
    const { el, setValue, save } = await mount((url, init) => {
      if (init?.method === 'PUT') return json({ error: 'El modelo debe tener entre 1 y 200 caracteres.' }, 400)
      return view(saved)(url, init)
    })
    await setValue('#ai-model', '')
    await save()
    expect(el.querySelector('[role="alert"]')?.textContent).toBe('El modelo debe tener entre 1 y 200 caracteres.')
  })

  it('deletes the configuration after an inline confirmation', async () => {
    const { el, calls, click } = await mount((url, init) => {
      if (init?.method === 'DELETE') return new Response(null, { status: 204 })
      return view(saved)(url, init)
    })
    await click('Borrar configuración')
    expect(calls.some(c => c.method === 'DELETE')).toBe(false)
    await click('Sí, borrar')
    expect(calls.find(c => c.method === 'DELETE')!.url).toBe('/api/ai/settings')
    expect(el.textContent).not.toContain('API key guardada')
    expect(el.querySelector('input[type="password"]')).not.toBeNull()
  })

  it('shows a 503 from saving as the not-configured message', async () => {
    const { el, save, setValue } = await mount((url, init) => {
      if (init?.method === 'PUT') return json({ error: 'El asistente no está configurado.' }, 503)
      return view(saved)(url, init)
    })
    await setValue('#ai-model', 'z')
    await save()
    expect(el.textContent).toContain('El asistente no está configurado en este servidor.')
  })
})
