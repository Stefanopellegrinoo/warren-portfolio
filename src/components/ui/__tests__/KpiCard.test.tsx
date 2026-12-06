// odd/tasks/ai-experience.md T6 (S5): a KPI can carry an "Explicar" button that asks the assistant about its figure.
import { describe, it, expect, vi, afterEach } from 'vitest'
import { renderToStaticMarkup } from 'react-dom/server'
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

import KpiCard from '../KpiCard'
import { assistantOpener, clearAssistantQuestion, pendingAssistantQuestion } from '@/components/assistant/open-state'

;(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true
afterEach(() => { document.body.innerHTML = ''; localStorage.clear(); clearAssistantQuestion(); assistantOpener.current = null })

describe('KpiCard', () => {
  it('without `explain` it is what it was: a label, a value and its captions, no button', () => {
    expect(renderToStaticMarkup(<dl><KpiCard label="Tasa de acierto" value="50,0 %" tone="warn">2 de 4</KpiCard></dl>)).toBe(
      '<dl><div class="min-w-0"><dt class="text-[13px] text-ink-3">Tasa de acierto</dt><dd class="text-base font-medium tabular-nums text-warn">50,0 %</dd><dd class="mt-0.5 break-words text-[13px] text-ink-3">2 de 4</dd></div></dl>',
    )
  })

  it('with `explain` it has a button named "Explicar <etiqueta>" after the value, and the label and value keep their place', async () => {
    const el = document.createElement('div')
    document.body.appendChild(el)
    await act(async () => { createRoot(el).render(<dl><KpiCard label="Tasa de acierto" value="50,0 %" explain="¿Qué es?" /></dl>) })
    const button = el.querySelector('button')!
    expect(button.getAttribute('aria-label')).toBe('Explicar Tasa de acierto')
    expect(button.type).toBe('button')
    expect(button.className).toContain('focus-visible:outline')
    expect(button.className).toContain('max-[819px]:h-11')
    expect(el.querySelector('dt')!.innerHTML).toBe('Tasa de acierto')
    expect(el.querySelector('dd')!.firstChild!.textContent).toBe('50,0 %')
    expect(el.querySelector('dd')!.contains(button)).toBe(true)
  })

  it('clicking asks the assistant with that exact question and opens it', async () => {
    const el = document.createElement('div')
    document.body.appendChild(el)
    await act(async () => { createRoot(el).render(<dl><KpiCard label="Tasa de acierto" value="50,0 %" explain="Explicame Tasa de acierto: 50,0 %." /></dl>) })
    const button = el.querySelector('button')!
    await act(async () => { button.click() })
    expect(pendingAssistantQuestion()).toBe('Explicame Tasa de acierto: 50,0 %.')
    expect(localStorage.getItem('warren-assistant-open')).toBe('1')
    expect(assistantOpener.current).toBe(button)
  })
})
