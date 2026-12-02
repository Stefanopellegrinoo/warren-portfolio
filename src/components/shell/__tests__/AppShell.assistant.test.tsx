// odd/tasks/ai-assistant.md S3: the assistant panel is mounted once in the shell and opens from the sidebar and the phone header.
import { describe, it, expect, vi, afterEach, beforeEach } from 'vitest'
import { renderToStaticMarkup } from 'react-dom/server'
import { createRoot } from 'react-dom/client'
import { act } from 'react-dom/test-utils'

// Node 25 ships a stub localStorage without methods; hoisted because the chart store reads it when it loads.
const stored = vi.hoisted(() => {
  const map = new Map<string, string>()
  Object.defineProperty(globalThis, 'localStorage', {
    configurable: true,
    value: { getItem: (k: string) => map.get(k) ?? null, setItem: (k: string, v: string) => void map.set(k, v), removeItem: (k: string) => void map.delete(k), clear: () => map.clear() },
  })
  return map
})

vi.mock('next/navigation', () => ({ usePathname: () => '/dashboard', useRouter: () => ({ push: vi.fn(), refresh: vi.fn() }) }))
vi.mock('sonner', () => ({ toast: { success: vi.fn(), error: vi.fn() } }))
import AppShell from '../AppShell'

;(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true
const flush = () => act(async () => { await new Promise(r => setTimeout(r, 0)) })
const json = (body: unknown) => new Response(JSON.stringify(body))
let urls: string[] = []

beforeEach(() => {
  stored.clear(); urls = []
  vi.stubGlobal('fetch', vi.fn(async (url: string) => {
    urls.push(url)
    if (url === '/api/ai/settings') return json({ providers: [], settings: { provider: 'anthropic', model: 'm', hasKey: true, updatedAt: '2026-12-01T00:00:00Z' } })
    if (url === '/api/ai/chats') return json({ chats: [] })
    throw new Error(`unexpected fetch ${url}`)
  }))
})
afterEach(() => { vi.unstubAllGlobals(); document.body.innerHTML = '' })

async function mount(path = '/dashboard') {
  const el = document.createElement('div')
  document.body.appendChild(el)
  const root = createRoot(el)
  await act(async () => { root.render(<AppShell pathnameForTest={path}><p>contenido</p></AppShell>) })
  await flush()
  const panel = () => el.querySelector<HTMLElement>('aside[aria-label="Asistente IA"]')!
  const toggles = () => [...el.querySelectorAll<HTMLButtonElement>('button[aria-controls="assistant-panel"]')]
  return { el, panel, toggles }
}

describe('AppShell: the assistant', () => {
  it('mounts one closed panel and asks the server for nothing until it opens', async () => {
    const { el, panel } = await mount()
    expect(el.querySelectorAll('aside[aria-label="Asistente IA"]')).toHaveLength(1)
    expect(panel().hidden).toBe(true)
    expect(urls).toEqual([])
  })

  it('has a toggle in the sidebar footer and one in the phone header, both named and expandable', async () => {
    const { el, toggles } = await mount()
    const [header, sidebar] = toggles()
    expect(toggles()).toHaveLength(2)
    expect(header.closest('header')).not.toBeNull()
    expect(sidebar.closest('#sidebar')).not.toBeNull()
    expect(sidebar.closest('div.mt-auto')).not.toBeNull()
    for (const t of toggles()) {
      expect(t.getAttribute('aria-expanded')).toBe('false')
      expect((t.getAttribute('aria-label') ?? t.textContent)).toMatch(/asistente/i)
    }
    expect(el.querySelector('#assistant-panel')).not.toBeNull()
  })

  it('opens from the sidebar toggle, loads the chat and remembers it on this device', async () => {
    const { panel, toggles } = await mount()
    await act(async () => { toggles()[1].click() })
    await flush()
    expect(panel().hidden).toBe(false)
    expect(urls).toContain('/api/ai/settings')
    expect(toggles().every(t => t.getAttribute('aria-expanded') === 'true')).toBe(true)
    expect(stored.get('warren-assistant-open')).toBe('1')
  })

  it('opens from the phone header toggle too', async () => {
    const { panel, toggles } = await mount()
    await act(async () => { toggles()[0].click() })
    expect(panel().hidden).toBe(false)
  })

  it('comes back open when this device left it open', async () => {
    stored.set('warren-assistant-open', '1')
    const { panel } = await mount()
    expect(panel().hidden).toBe(false)
  })

  it('closes with the panel button and remembers that, giving the focus back to the toggle', async () => {
    const { el, panel, toggles } = await mount()
    await act(async () => { toggles()[1].click() })
    await flush()
    await act(async () => { el.querySelector<HTMLButtonElement>('button[aria-label="Cerrar asistente"]')!.click() })
    expect(panel().hidden).toBe(true)
    expect(stored.get('warren-assistant-open')).toBe('0')
    expect(document.activeElement).toBe(toggles()[1])
  })

  it('renders closed in the server markup, so hydration matches', () => {
    const html = renderToStaticMarkup(<AppShell pathnameForTest="/dashboard"><p>x</p></AppShell>)
    expect(html).toMatch(/<aside[^>]*aria-label="Asistente IA"[^>]*hidden/)
  })

  it('keeps the panel above the page but under the menu drawer (z 25 against the sidebar 30)', async () => {
    const { panel } = await mount()
    expect(panel().className).toContain('z-[25]')
  })
})
