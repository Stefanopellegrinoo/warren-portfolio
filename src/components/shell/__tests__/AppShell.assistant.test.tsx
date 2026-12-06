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
import { setAssistantBusy } from '@/components/assistant/open-state'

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
afterEach(() => { vi.unstubAllGlobals(); document.body.innerHTML = ''; setAssistantBusy(false) })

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

  const grid = (el: HTMLElement) => el.firstElementChild!.classList
  const ctrlJ = (init: KeyboardEventInit = {}) => act(async () => { window.dispatchEvent(new KeyboardEvent('keydown', { key: 'j', ctrlKey: true, bubbles: true, cancelable: true, ...init })) })

  it('docked, an open panel is a third 440 px column that pushes the page; closed, the grid has none', async () => {
    const { el, toggles } = await mount()
    const third = 'min-[1200px]:grid-cols-[264px_minmax(0,1fr)_440px]'
    const thirdIcons = 'min-[1200px]:[[data-menu=icons]_&]:grid-cols-[64px_minmax(0,1fr)_440px]'
    expect(grid(el).contains(third)).toBe(false)
    await act(async () => { toggles()[1].click() })
    await flush()
    expect(grid(el).contains(third)).toBe(true)
    expect(grid(el).contains('min-[820px]:grid-cols-[264px_minmax(0,1fr)]')).toBe(true)
    // the icon-only menu keeps its narrow first column
    expect(grid(el).contains(thirdIcons)).toBe(false)
    await act(async () => { el.querySelector<HTMLButtonElement>('button[aria-label="Cerrar asistente"]')!.click() })
    expect(grid(el).contains(third)).toBe(false)
  })

  it('on a page with the icon-only menu the open grid keeps the 64 px column', async () => {
    stored.set('warren-assistant-open', '1')
    const { el } = await mount('/trading')
    expect(grid(el).contains('min-[1200px]:[[data-menu=icons]_&]:grid-cols-[64px_minmax(0,1fr)_440px]')).toBe(true)
  })

  it('Ctrl+J toggles the panel and remembers it', async () => {
    const { panel } = await mount()
    expect(panel().hidden).toBe(true)
    await ctrlJ()
    await flush()
    expect(panel().hidden).toBe(false)
    expect(stored.get('warren-assistant-open')).toBe('1')
    await ctrlJ()
    expect(panel().hidden).toBe(true)
    expect(stored.get('warren-assistant-open')).toBe('0')
  })

  it('Ctrl+J, and Cmd+J, are claimed from the browser; J alone and Ctrl+Shift+J are not', async () => {
    const { panel } = await mount()
    const seen: boolean[] = []
    const spy = (e: Event) => seen.push(e.defaultPrevented)
    window.addEventListener('keydown', spy)
    await ctrlJ()
    await ctrlJ({ ctrlKey: false, metaKey: true })
    await ctrlJ({ ctrlKey: false })
    await ctrlJ({ shiftKey: true })
    window.removeEventListener('keydown', spy)
    expect(seen).toEqual([true, true, false, false])
    expect(panel().hidden).toBe(true) // opened, closed, and the two others did nothing
  })

  it('gives the focus back to what had it when Ctrl+J opened the panel', async () => {
    const { el, panel } = await mount()
    const search = el.querySelector<HTMLButtonElement>('button[aria-keyshortcuts="Control+K"]')!
    search.focus()
    await ctrlJ()
    await flush()
    expect(panel().hidden).toBe(false)
    await act(async () => { panel().querySelector('textarea')!.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true })) })
    expect(panel().hidden).toBe(true)
    expect(document.activeElement).toBe(search)
  })

  it('shows a dot on the closed opener while an answer streams, and says it', async () => {
    const { toggles } = await mount()
    const dot = (t: HTMLElement) => t.querySelector('[data-streaming]')
    expect(toggles().map(dot)).toEqual([null, null])
    await act(async () => { setAssistantBusy(true) })
    expect(toggles().every(t => dot(t) !== null)).toBe(true)
    expect(toggles().every(t => /respondiendo/i.test(t.getAttribute('aria-label') ?? t.textContent ?? ''))).toBe(true)
    await act(async () => { toggles()[1].click() })
    await flush()
    expect(toggles().map(dot)).toEqual([null, null]) // open: the answer is in plain sight
    await act(async () => { setAssistantBusy(false) })
  })

  it('names the shortcut on the sidebar toggle', async () => {
    const { toggles } = await mount()
    expect(toggles()[1].textContent).toContain('Ctrl J')
  })
})
