// odd/tasks/ai-experience.md S13, T9d: "Analizar con IA" on the ON page is the asset page's card (T9b) with the ON's words and the
// ISIN as the ticker. Its states are tested with the card itself; here, what is the ON's own.
import { describe, it, expect, vi, afterEach, beforeEach } from 'vitest'
import { createRoot, type Root } from 'react-dom/client'
import { act } from 'react-dom/test-utils'

vi.hoisted(() => {
  const data = new Map<string, string>()
  Object.defineProperty(globalThis, 'localStorage', {
    configurable: true,
    value: { getItem: (k: string) => data.get(k) ?? null, setItem: (k: string, v: string) => void data.set(k, v), removeItem: (k: string) => void data.delete(k), clear: () => data.clear() },
  })
})

import OnAnalysisCard from '../OnAnalysisCard'
import { ADVICE_NOTICE } from '@/lib/ai/guard'
import { clearAssistantQuestion, pendingAssistantQuestion } from '@/components/assistant/open-state'

;(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true

const ISIN = 'ARYPF0000012'
const analysis = (over: object = {}) => ({ ticker: ISIN, asOf: '2026-12-05', text: `- **Rendimiento:** TIR de 8,1 %.\n\n${ADVICE_NOTICE}`, provider: 'opencode-go', model: 'kimi-k3', createdAt: '2026-12-07T15:00:00.000Z', ...over })
const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } })
const fetchMock = vi.fn()
let roots: Root[] = []

async function mount() {
  const el = document.createElement('div')
  document.body.appendChild(el)
  const root = createRoot(el)
  roots.push(root)
  await act(async () => { root.render(<OnAnalysisCard isin={ISIN} ticker="YMCJO" />) })
  await act(async () => {})
  return el
}
const button = (el: HTMLElement, name: string) => [...el.querySelectorAll('button')].find(b => b.textContent?.includes(name))
const click = async (b: Element | undefined) => { await act(async () => { (b as HTMLElement).click() }); await act(async () => {}) }
const text = (el: Element) => (el.textContent ?? '').replace(/ /g, ' ')

beforeEach(() => { fetchMock.mockReset().mockResolvedValue(json({ status: 'none' })); vi.stubGlobal('fetch', fetchMock) })
afterEach(() => {
  act(() => roots.forEach(r => r.unmount()))
  roots = []
  document.body.innerHTML = ''
  localStorage.clear()
  clearAssistantQuestion()
  vi.unstubAllGlobals()
})

describe('OnAnalysisCard', () => {
  it('idle: reads once with the ISIN as ticker, shows "Análisis con IA", the button and the quota line; the click posts the ISIN', async () => {
    const el = await mount()
    expect(fetchMock.mock.calls.map(c => [c[0], c[1]?.method ?? 'GET'])).toEqual([[`/api/ai/asset-analysis?ticker=${ISIN}`, 'GET']])
    expect(el.querySelector('section h3')!.textContent).toBe('Análisis con IA')
    expect(text(el)).toContain('Usa tu asistente y tu cuota')
    fetchMock.mockReturnValue(new Promise<Response>(() => {}))
    await click(button(el, 'Analizar con IA'))
    expect(JSON.parse(fetchMock.mock.calls[1][1].body)).toEqual({ ticker: ISIN })
    expect(text(el)).toContain('Analizando la ON…')
    expect(text(el)).not.toContain('balance')
  })

  it('ready: the text, "Basado en los datos al <fecha>" (not "balance") and "Preguntar más" about this ON', async () => {
    fetchMock.mockResolvedValue(json({ status: 'ready', analysis: analysis() }))
    const el = await mount()
    expect(text(el)).toContain('TIR de 8,1 %')
    expect(text(el)).toContain('Basado en los datos al 5 de diciembre de 2026')
    expect(text(el)).not.toContain('Basado en el balance')
    await click(button(el, 'Preguntar más'))
    expect(pendingAssistantQuestion()).toBe('Contame más del análisis de la ON YMCJO.')
  })

  it('newer data: "Hay datos nuevos" with the button; not configured: the link says "esta ON"', async () => {
    fetchMock.mockResolvedValue(json({ status: 'none', stale: true, previous: analysis({ asOf: '2026-12-01' }) }))
    let el = await mount()
    expect(text(el)).toContain('Hay datos nuevos')
    expect(button(el, 'Analizar con IA')).toBeTruthy()
    document.body.innerHTML = ''
    fetchMock.mockReset().mockResolvedValue(json({ status: 'not_set_up' }))
    el = await mount()
    expect(el.querySelector('a')!.textContent).toBe('Configurá el asistente para analizar esta ON con IA.')
    expect(el.querySelector('a')!.getAttribute('href')).toBe('/asistente')
  })
})
