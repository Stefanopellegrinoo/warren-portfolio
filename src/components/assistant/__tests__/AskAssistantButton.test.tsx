// odd/tasks/ai-experience.md T6 (S3): the "Preguntar a Warren" button opens the assistant with a question ready.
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

import AskAssistantButton from '../AskAssistantButton'
import { assistantOpener, clearAssistantQuestion, pendingAssistantQuestion } from '../open-state'
import { howIsTicker, onIsin, suggestionsFor } from '../suggestions'

;(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true
afterEach(() => { document.body.innerHTML = ''; localStorage.clear(); clearAssistantQuestion(); assistantOpener.current = null })

async function mount(question: string) {
  const el = document.createElement('div')
  document.body.appendChild(el)
  await act(async () => { createRoot(el).render(<AskAssistantButton question={question} />) })
  return el.querySelector('button')!
}

describe('AskAssistantButton', () => {
  it('is a named button with the sparkles icon, a visible focus ring and a 44 px target on phones', async () => {
    const b = await mount('¿Cómo viene GGAL en mi cartera?')
    expect(b.tagName).toBe('BUTTON')
    expect(b.type).toBe('button')
    expect(b.textContent).toBe('Preguntar a Warren')
    expect(b.querySelector('svg[aria-hidden="true"]')).not.toBeNull()
    expect(b.className).toContain('focus-visible:outline')
    expect(b.className).toContain('max-[819px]:min-h-11')
  })

  it('on click opens the assistant with its question and remembers itself to take the focus back', async () => {
    const b = await mount('¿Cómo viene GGAL en mi cartera?')
    await act(async () => { b.click() })
    expect(pendingAssistantQuestion()).toBe('¿Cómo viene GGAL en mi cartera?')
    expect(localStorage.getItem('warren-assistant-open')).toBe('1')
    expect(assistantOpener.current).toBe(b)
  })
})

describe('the ON page', () => {
  it('reads the ISIN from /ons/[isin] and from nothing else under /ons', () => {
    expect(onIsin('/ons/ARYPF0000012')).toBe('ARYPF0000012')
    expect(onIsin('/ons/arypf0000012?x=1')).toBe('ARYPF0000012')
    for (const path of ['/ons', '/ons/mi-cartera', '/ons/carteras', '/ons/carteras/abc', '/activo/ARYPF0000012', '/dashboard']) expect(onIsin(path), path).toBeUndefined()
  })

  it('offers questions about this ON, first', () => {
    expect(suggestionsFor('/ons/ARYPF0000012', '')).toEqual(['¿Cómo viene esta ON?', '¿Qué riesgo tiene esta ON?', '¿Qué TIR tiene esta ON?'])
    expect(suggestionsFor('/ons/mi-cartera', '')[0]).toBe('¿Cómo viene mi cartera hoy?')
  })
})

describe('howIsTicker', () => {
  it('is the asset page\'s first suggestion, and names the ticker without its exchange', () => {
    expect(howIsTicker('BCBA:GGAL')).toBe('¿Cómo viene GGAL en mi cartera?')
    expect(howIsTicker('MELI')).toBe('¿Cómo viene MELI en mi cartera?')
    expect(suggestionsFor('/activo/BCBA%3AGGAL', '')[0]).toBe(howIsTicker('BCBA:GGAL'))
    expect(suggestionsFor('/trading', 'BCBA:GGAL')).toContain(howIsTicker('BCBA:GGAL'))
  })
})
