// odd/tasks/ai-experience.md T2c: the phone's chart bar has an entry to the assistant (Gráficos draws no shell header there).
import { describe, it, expect, vi, afterEach } from 'vitest'
import { createRoot } from 'react-dom/client'
import { act } from 'react-dom/test-utils'

// Node 25 ships a stub localStorage without methods; the assistant remembers its state in a real one.
vi.hoisted(() => {
  const data = new Map<string, string>()
  Object.defineProperty(globalThis, 'localStorage', {
    configurable: true,
    value: { getItem: (k: string) => data.get(k) ?? null, setItem: (k: string, v: string) => void data.set(k, v), removeItem: (k: string) => void data.delete(k), clear: () => data.clear() },
  })
})

// The chart's own controls have their tests; here only the bar's own buttons matter.
vi.mock('@/components/trading/chart/TimeframeSelector', () => ({ TimeframePicker: () => <button type="button">1D</button> }))
vi.mock('@/components/trading/chart/IndicatorMenu', () => ({ IndicatorMenu: () => <button type="button">Indicadores</button> }))
import { PhoneBar } from '../PhoneBar'
import { assistantOpener, setAssistantBusy } from '@/components/assistant/open-state'

;(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true
afterEach(() => { document.body.innerHTML = ''; localStorage.clear(); setAssistantBusy(false); assistantOpener.current = null })

async function mount(view: 'chart' | 'list' = 'chart') {
  const el = document.createElement('div')
  document.body.appendChild(el)
  const onViewChange = vi.fn()
  await act(async () => { createRoot(el).render(<PhoneBar view={view} onViewChange={onViewChange} drawingSlot={() => {}} />) })
  const entry = () => el.querySelector<HTMLButtonElement>('button[aria-controls="assistant-panel"]')!
  return { el, entry, onViewChange }
}

describe('PhoneBar: assistant entry', () => {
  it.each(['chart', 'list'] as const)('has a named, expandable assistant button in the %s view', async (view) => {
    const { entry } = await mount(view)
    expect(entry().getAttribute('aria-label')).toBe('Preguntar al asistente')
    expect(entry().getAttribute('aria-expanded')).toBe('false')
    expect(entry().textContent).toContain('Asistente')
  })

  it('opens the assistant, remembers the opener to give the focus back, and toggles it closed', async () => {
    const { entry } = await mount()
    await act(async () => { entry().click() })
    expect(localStorage.getItem('warren-assistant-open')).toBe('1')
    expect(assistantOpener.current).toBe(entry())
    expect(entry().getAttribute('aria-expanded')).toBe('true')
    await act(async () => { entry().click() })
    expect(localStorage.getItem('warren-assistant-open')).toBe('0')
    expect(entry().getAttribute('aria-expanded')).toBe('false')
  })

  it('shows a dot while an answer streams in the closed panel', async () => {
    const { entry } = await mount()
    expect(entry().querySelector('[data-streaming]')).toBeNull()
    await act(async () => { setAssistantBusy(true) })
    expect(entry().querySelector('[data-streaming]')).not.toBeNull()
    expect(entry().getAttribute('aria-label')).toBe('Preguntar al asistente (respondiendo)')
  })

  it('keeps the view switch working', async () => {
    const { el, onViewChange } = await mount('chart')
    await act(async () => { [...el.querySelectorAll('button')].find(b => b.textContent === 'Lista')!.click() })
    expect(onViewChange).toHaveBeenCalledWith('list')
  })

  it('stays a phone-only bar, with the same 56 px buttons', async () => {
    const { el, entry } = await mount()
    expect(el.querySelector('[data-phone-bar]')!.className).toContain('min-[820px]:hidden')
    expect(entry().className).toContain('h-14')
  })
})
