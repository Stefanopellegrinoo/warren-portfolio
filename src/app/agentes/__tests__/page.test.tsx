// odd/tasks/agent-cli.md S1: personal tokens are created, listed and revoked in the app.
import { describe, it, expect, vi, afterEach } from 'vitest'
import { createRoot } from 'react-dom/client'
import { act } from 'react-dom/test-utils'
import AgentsPage from '../page'

;(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true
afterEach(() => { vi.unstubAllGlobals(); document.body.innerHTML = '' })

const TOKEN = 'wpt_' + 'A'.repeat(43)
const existing = { id: 't1', name: 'Claude', prefix: 'abc123', // Noon on the 20th in the process's own timezone, so the rendered date is the same anywhere.
  created_at: new Date(2026, 10, 20, 12).toISOString() }
const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status })

type Handler = (url: string, init?: RequestInit) => Response | Promise<Response>
const flush = () => act(async () => { await new Promise(r => setTimeout(r, 0)) })

async function mount(handler: Handler) {
  const fetchMock = vi.fn(async (url: string, init?: RequestInit) => handler(url, init))
  vi.stubGlobal('fetch', fetchMock)
  const el = document.createElement('div')
  document.body.appendChild(el)
  const root = createRoot(el)
  await act(async () => { root.render(<AgentsPage />) })
  await flush()
  const button = (name: string) => [...el.querySelectorAll('button')].find(b => (b.getAttribute('aria-label') ?? b.textContent) === name)
  const click = async (name: string) => { await act(async () => { button(name)!.click() }); await flush() }
  const type = async (value: string) => {
    const input = el.querySelector<HTMLInputElement>('#token-name')!
    await act(async () => {
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(input, value)
      input.dispatchEvent(new Event('input', { bubbles: true }))
    })
  }
  const submit = async () => {
    await act(async () => { el.querySelector('form')!.requestSubmit() })
    await flush()
  }
  return { el, fetchMock, button, click, type, submit, unmount: () => act(() => root.unmount()) }
}

const listOnly: Handler = (url) => {
  if (url === '/api/agent-tokens') return json({ tokens: [existing] })
  throw new Error(`unexpected fetch ${url}`)
}

describe('Agentes de IA page', () => {
  it('explains the tokens and lists the own tokens by name, prefix and date, never a value', async () => {
    const { el } = await mount(listOnly)
    expect(el.querySelector('h1')?.textContent).toBe('Agentes de IA')
    expect(el.textContent).toContain('warren')
    expect(el.textContent).toMatch(/solo lectura/i)
    const row = el.querySelector('li')!
    expect(row.textContent).toContain('Claude')
    expect(row.textContent).toContain('wpt_abc123…')
    expect(row.textContent).toContain('20/11/2026')
    expect(el.querySelector('label[for="token-name"]')?.textContent).toBe('Nombre')
  })

  it('creates a token with the trimmed name, shows its value once and adds it to the list without the value', async () => {
    const created = { id: 't2', name: 'Codex', prefix: 'zzz999', created_at: '2026-12-02T12:00:00Z', token: TOKEN }
    let body: unknown
    const { el, type, submit, click } = await mount((url, init) => {
      if (url === '/api/agent-tokens' && init?.method === 'POST') { body = JSON.parse(String(init.body)); return json(created, 201) }
      return listOnly(url)
    })
    await type('  Codex  ')
    await submit()

    expect(body).toEqual({ name: 'Codex' })
    const box = el.querySelector('[role="status"][aria-label="Token creado"]')!
    expect(box.textContent).toContain(TOKEN)
    expect(box.textContent).toMatch(/no se va a volver a mostrar/i)
    const rows = [...el.querySelectorAll('li')].map(li => li.textContent)
    expect(rows[0]).toContain('Codex')
    expect(rows[0]).toContain('wpt_zzz999…')
    expect(rows.join()).not.toContain(TOKEN)
    expect(el.querySelector<HTMLInputElement>('#token-name')!.value).toBe('')

    await click('Listo, ya lo guardé')
    expect(el.textContent).not.toContain(TOKEN)
  })

  it('copies the token value to the clipboard', async () => {
    const writeText = vi.fn(async () => {})
    vi.stubGlobal('navigator', { ...navigator, clipboard: { writeText } })
    const { type, submit, click, el } = await mount((url, init) => {
      if (init?.method === 'POST') return json({ id: 't2', name: 'Codex', prefix: 'zzz999', created_at: '2026-12-02T12:00:00Z', token: TOKEN }, 201)
      return listOnly(url)
    })
    await type('Codex')
    await submit()
    await click('Copiar')
    expect(writeText).toHaveBeenCalledWith(TOKEN)
    expect(el.textContent).toContain('Copiado')
  })

  it('does not show the value again after leaving the page', async () => {
    const handler: Handler = (url, init) => {
      if (init?.method === 'POST') return json({ id: 't2', name: 'Codex', prefix: 'zzz999', created_at: '2026-12-02T12:00:00Z', token: TOKEN }, 201)
      return listOnly(url)
    }
    const first = await mount(handler)
    await first.type('Codex')
    await first.submit()
    expect(first.el.textContent).toContain(TOKEN)
    first.unmount()
    document.body.innerHTML = ''

    const again = await mount(handler)
    expect(again.el.textContent).not.toContain(TOKEN)
  })

  it('shows the API error inline and keeps the list unchanged', async () => {
    const { el, type, submit } = await mount((url, init) => {
      if (init?.method === 'POST') return json({ error: 'El nombre debe tener entre 1 y 60 caracteres.' }, 400)
      return listOnly(url)
    })
    await type('x'.repeat(61))
    await submit()
    expect(el.querySelector('[role="alert"]')?.textContent).toContain('El nombre debe tener entre 1 y 60 caracteres.')
    expect(el.querySelectorAll('li')).toHaveLength(1)
    expect(el.querySelector('[aria-label="Token creado"]')).toBeNull()
  })

  it('disables the create button while the request is in flight', async () => {
    let finish!: () => void
    const { type, submit, button } = await mount(async (url, init) => {
      if (init?.method === 'POST') {
        await new Promise<void>(r => { finish = r })
        return json({ id: 't2', name: 'Codex', prefix: 'zzz999', created_at: '2026-12-02T12:00:00Z', token: TOKEN }, 201)
      }
      return listOnly(url)
    })
    await type('Codex')
    await submit()
    expect(button('Crear token')!.disabled).toBe(true)
    await act(async () => { finish() })
    await flush()
    expect(button('Crear token')!.disabled).toBe(false)
  })

  it('revokes a token only after confirming, then removes it from the list', async () => {
    const { el, fetchMock, click } = await mount((url, init) => {
      if (url === '/api/agent-tokens/t1' && init?.method === 'DELETE') return new Response(null, { status: 204 })
      return listOnly(url)
    })
    await click('Revocar Claude')
    expect(fetchMock.mock.calls.some(([, init]) => init?.method === 'DELETE')).toBe(false)
    expect(el.textContent).toContain('¿Revocar el token?')

    await click('Sí, revocar')
    expect(fetchMock).toHaveBeenCalledWith('/api/agent-tokens/t1', expect.objectContaining({ method: 'DELETE' }))
    expect(el.querySelectorAll('li')).toHaveLength(0)
    expect(el.textContent).toContain('Todavía no creaste tokens.')
  })

  it('shows the API error when revoking fails and keeps the token', async () => {
    const { el, click } = await mount((url, init) => {
      if (init?.method === 'DELETE') return json({ error: 'Token no encontrado.' }, 404)
      return listOnly(url)
    })
    await click('Revocar Claude')
    await click('Sí, revocar')
    expect(el.querySelector('[role="alert"]')?.textContent).toContain('Token no encontrado.')
    expect(el.querySelectorAll('li')).toHaveLength(1)
  })

  it('sends an expired session to the login, coming back to the page', async () => {
    const assign = vi.fn()
    vi.stubGlobal('location', { ...window.location, pathname: '/agentes', search: '', assign })
    await mount(() => json({ error: 'No autorizado' }, 401))
    expect(assign).toHaveBeenCalledWith(expect.stringContaining(encodeURIComponent('/agentes')))
  })
})
