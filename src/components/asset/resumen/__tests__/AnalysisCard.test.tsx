// odd/tasks/ai-experience.md S11, T9b: the "Analizar con IA" card at the end of Resumen. It reads GET /api/ai/asset-analysis
// once (never generating) and generates only on the click, with POST. Every state is told apart.
import { describe, it, expect, vi, afterEach, beforeEach } from 'vitest'
import type { ComponentProps } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { act } from 'react-dom/test-utils'

// Node 25 ships a stub localStorage without methods; the assistant remembers its state in a real one.
vi.hoisted(() => {
  const data = new Map<string, string>()
  Object.defineProperty(globalThis, 'localStorage', {
    configurable: true,
    value: { getItem: (k: string) => data.get(k) ?? null, setItem: (k: string, v: string) => void data.set(k, v), removeItem: (k: string) => void data.delete(k), clear: () => data.clear() },
  })
})

// The lib is only read for its error constant (below): its server-side imports stay out of this test.
vi.mock('@/lib/ai/providers', () => ({ streamChat: vi.fn() }))
vi.mock('@/lib/positions-payload', () => ({ loadPositionsPayload: vi.fn() }))
vi.mock('@/lib/fundamentals/service', () => ({ getAssetStatements: vi.fn(), getAssetPage: vi.fn() }))
vi.mock('@/lib/ai/crypto', () => ({ decryptApiKey: vi.fn() }))
vi.mock('@/lib/supabase-server', () => ({ createServiceClient: vi.fn() }))

import { AnalysisCard } from '../AnalysisCard'
import { ANALYSIS_ERROR } from '@/lib/ai/asset-analysis'
import { ADVICE_NOTICE } from '@/lib/ai/guard'
import { clearAssistantQuestion, pendingAssistantQuestion } from '@/components/assistant/open-state'

;(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true

const analysis = (over: object = {}) => ({ ticker: 'MELI', asOf: '2026-06-30', text: `- **Fortaleza:** crece 46 %.\n- **Riesgo:** deuda.\n\n${ADVICE_NOTICE}`, provider: 'opencode-go', model: 'kimi-k3', createdAt: '2026-12-07T15:00:00.000Z', ...over })
const READY = { status: 'ready', analysis: analysis() }
const NONE = { status: 'none' }
const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } })
const fetchMock = vi.fn()
let roots: Root[] = []

async function mount(ticker = 'MELI', copy?: ComponentProps<typeof AnalysisCard>['copy']) {
  const el = document.createElement('div')
  document.body.appendChild(el)
  const root = createRoot(el)
  roots.push(root)
  await act(async () => { root.render(<AnalysisCard ticker={ticker} copy={copy} />) })
  await act(async () => {}) // the fetch settles
  return el
}
const button = (el: HTMLElement, name: string) => [...el.querySelectorAll('button')].find(b => b.textContent?.includes(name))
const click = async (b: Element | undefined) => { await act(async () => { (b as HTMLElement).click() }); await act(async () => {}) }
const text = (el: Element) => (el.textContent ?? '').replace(/ /g, ' ')
const calls = () => fetchMock.mock.calls.map(c => [c[0], c[1]?.method ?? 'GET'])

beforeEach(() => { fetchMock.mockReset().mockResolvedValue(json(NONE)); vi.stubGlobal('fetch', fetchMock) })
afterEach(() => {
  act(() => roots.forEach(r => r.unmount()))
  roots = []
  document.body.innerHTML = ''
  localStorage.clear()
  clearAssistantQuestion()
  vi.unstubAllGlobals()
})

describe('AnalysisCard', () => {
  it('reads once with GET and the ticker, never generates and never polls', async () => {
    vi.useFakeTimers()
    try {
      await mount('BCBA:GGAL')
      await act(async () => { await vi.advanceTimersByTimeAsync(10 * 60_000) })
      expect(calls()).toEqual([['/api/ai/asset-analysis?ticker=BCBA%3AGGAL', 'GET']])
    } finally { vi.useRealTimers() }
  })

  it('idle: the title, the "Analizar con IA" button and "Usa tu asistente y tu cuota"', async () => {
    const el = await mount()
    expect(el.querySelector('section h3')!.textContent).toBe('Análisis con IA')
    expect(button(el, 'Analizar con IA')).toBeTruthy()
    expect(text(el)).toContain('Usa tu asistente y tu cuota')
    expect(el.querySelector('[aria-live="polite"]')).toBeTruthy()
    expect(button(el, 'Preguntar más')).toBeUndefined()
  })

  it('the click generates with POST { ticker }; while it runs it says so, in the polite region, with no button', async () => {
    let answer!: (r: Response) => void
    const el = await mount()
    fetchMock.mockReturnValue(new Promise<Response>(r => { answer = r }))
    await click(button(el, 'Analizar con IA'))
    expect(calls()[1]).toEqual(['/api/ai/asset-analysis', 'POST'])
    expect(JSON.parse(fetchMock.mock.calls[1][1].body)).toEqual({ ticker: 'MELI' })
    const live = el.querySelector('[aria-live="polite"]')!
    expect(live.textContent).toContain('Analizando el balance…')
    expect(live.getAttribute('aria-busy')).toBe('true')
    expect(el.querySelector('button')).toBeNull()
    await act(async () => { answer(json(READY)) })
    expect(text(el)).toContain('crece 46 %')
    expect(el.querySelector('[aria-live="polite"]')!.getAttribute('aria-busy')).toBe('false')
  })

  it('ready: the text, the advice notice apart, "Basado en el balance al <fecha>" and "Preguntar más"; no generate button', async () => {
    fetchMock.mockResolvedValue(json(READY))
    const el = await mount()
    expect(text(el)).toContain('Fortaleza:')
    expect(el.querySelectorAll('li')).toHaveLength(2)
    expect(el.querySelector('[data-notice="advice"]')!.textContent).toBe(ADVICE_NOTICE)
    expect(text(el.querySelector('li')!.parentElement!.parentElement!)).not.toContain(ADVICE_NOTICE)
    expect(text(el)).toContain('Basado en el balance al 30 de junio de 2026')
    expect(button(el, 'Analizar con IA')).toBeUndefined()
    expect(text(el)).not.toContain('Hay un balance nuevo')
  })

  it('"Preguntar más" opens the assistant with the question about the ticker', async () => {
    fetchMock.mockResolvedValue(json(READY))
    const el = await mount()
    await click(button(el, 'Preguntar más'))
    expect(pendingAssistantQuestion()).toBe('Contame más del análisis de MELI.')
  })

  it('a newer balance: "Hay un balance nuevo", the button again, and the previous text with its own date', async () => {
    fetchMock.mockResolvedValue(json({ status: 'none', stale: true, previous: analysis({ asOf: '2026-03-31', text: '- **Riesgo:** viejo.' }) }))
    const el = await mount()
    expect(text(el)).toContain('Hay un balance nuevo')
    expect(button(el, 'Analizar con IA')).toBeTruthy()
    expect(text(el)).toContain('viejo')
    expect(text(el)).toContain('Basado en el balance al 31 de marzo de 2026')
    expect(text(el)).not.toContain('Usa tu asistente y tu cuota')
  })

  it('error: the message and "Reintentar", which generates again; the previous text stays', async () => {
    fetchMock.mockResolvedValueOnce(json({ status: 'none', stale: true, previous: analysis({ asOf: '2026-03-31', text: '- viejo.' }) }))
    const el = await mount()
    fetchMock.mockResolvedValueOnce(json({ status: 'error', message: 'No pudimos armar el análisis. Probá de nuevo en un rato.' }))
    await click(button(el, 'Analizar con IA'))
    expect(text(el)).toContain('No pudimos armar el análisis. Probá de nuevo en un rato.')
    expect(text(el)).toContain('viejo')
    expect(button(el, 'Analizar con IA')).toBeUndefined()
    fetchMock.mockResolvedValueOnce(json(READY))
    await click(button(el, 'Reintentar'))
    expect(calls().filter(c => c[1] === 'POST')).toHaveLength(2)
    expect(text(el)).toContain('Basado en el balance al 30 de junio de 2026')
  })

  it('a failed request or a 429 is an error with a retry; the 429 shows its wait message', async () => {
    const el = await mount()
    fetchMock.mockRejectedValueOnce(new Error('network'))
    await click(button(el, 'Analizar con IA'))
    // R2: the card cannot import the server module's constant (a client file), so its copy is pinned to it here.
    expect(text(el)).toContain(ANALYSIS_ERROR)
    fetchMock.mockResolvedValueOnce(json({ error: 'Demasiados pedidos. Probá en un minuto.' }, 429))
    await click(button(el, 'Reintentar'))
    expect(text(el)).toContain('Demasiados pedidos. Probá en un minuto.')
    expect(button(el, 'Reintentar')).toBeTruthy()
  })

  it('not configured (GET not_set_up, or a 409 on the click): one line linking to /asistente, no button', async () => {
    fetchMock.mockResolvedValue(json({ status: 'not_set_up' }))
    let el = await mount()
    const link = el.querySelector('a')!
    expect(link.getAttribute('href')).toBe('/asistente')
    expect(el.querySelector('button')).toBeNull()
    document.body.innerHTML = ''
    fetchMock.mockReset().mockResolvedValueOnce(json(NONE)).mockResolvedValueOnce(json({ error: 'Configurá tu proveedor y API key.' }, 409))
    el = await mount()
    await click(button(el, 'Analizar con IA'))
    expect(el.querySelector('a')!.getAttribute('href')).toBe('/asistente')
  })

  it('nothing to show without a session, an assistant on the server or balances: the card is gone', async () => {
    for (const res of [json({}, 401), json({}, 503), json({ status: 'unavailable' })]) {
      document.body.innerHTML = ''
      fetchMock.mockReset().mockResolvedValue(res)
      const el = await mount()
      expect(el.querySelector('section')).toBeNull()
    }
  })

  it('a failing read is an error state with a retry, not a crash', async () => {
    fetchMock.mockRejectedValue(new Error('network'))
    const el = await mount()
    expect(button(el, 'Reintentar')).toBeTruthy()
  })

  it('real buttons with a visible focus ring and a 44 px target under 820 px; no fixed widths', async () => {
    fetchMock.mockResolvedValue(json({ status: 'none', stale: true, previous: analysis() }))
    const el = await mount()
    for (const b of el.querySelectorAll('button')) {
      expect(b.getAttribute('type')).toBe('button')
      expect(b.className).toContain('focus-visible:outline-ring')
      expect(b.className).toContain('max-[819px]:min-h-11')
    }
    expect(el.innerHTML).not.toMatch(/\bw-\[\d+px\]|min-w-\[\d+px\]/)
  })

  // T9d: the ON page reuses the card with its own words; everything else (states, endpoint, focus, targets) is shared.
  describe('with its own copy (the ON page)', () => {
    const COPY = {
      basedOn: 'Basado en los datos al', analyzing: 'Analizando la ON…', newData: 'Hay datos nuevos', notSetUp: 'Configurá el asistente para analizar esta ON con IA.',
      question: 'Contame más del análisis de esta ON.',
    }
    const ISIN = 'ARYPF0000012'

    it('talks to the same endpoint with the ISIN as ticker, and uses the copy for the busy line and the idle hint', async () => {
      let answer!: (r: Response) => void
      const el = await mount(ISIN, COPY)
      expect(calls()).toEqual([[`/api/ai/asset-analysis?ticker=${ISIN}`, 'GET']])
      fetchMock.mockReturnValue(new Promise<Response>(r => { answer = r }))
      await click(button(el, 'Analizar con IA'))
      expect(JSON.parse(fetchMock.mock.calls[1][1].body)).toEqual({ ticker: ISIN })
      expect(el.querySelector('[aria-live="polite"]')!.textContent).toContain('Analizando la ON…')
      expect(text(el)).not.toContain('Analizando el balance')
      await act(async () => { answer(json(READY)) })
    })

    it('ready: "Basado en los datos al <fecha>" and "Preguntar más" asks the copy\'s question', async () => {
      fetchMock.mockResolvedValue(json({ status: 'ready', analysis: analysis({ ticker: ISIN, asOf: '2026-12-05' }) }))
      const el = await mount(ISIN, COPY)
      expect(text(el)).toContain('Basado en los datos al 5 de diciembre de 2026')
      expect(text(el)).not.toContain('Basado en el balance')
      await click(button(el, 'Preguntar más'))
      expect(pendingAssistantQuestion()).toBe('Contame más del análisis de esta ON.')
    })

    it('newer data and not configured use the copy; the idle line keeps "Usa tu asistente y tu cuota"', async () => {
      fetchMock.mockResolvedValue(json({ status: 'none', stale: true, previous: analysis({ ticker: ISIN, asOf: '2026-12-01' }) }))
      let el = await mount(ISIN, COPY)
      expect(text(el)).toContain('Hay datos nuevos')
      expect(text(el)).not.toContain('Hay un balance nuevo')
      expect(text(el)).toContain('Basado en los datos al 1 de diciembre de 2026')
      document.body.innerHTML = ''
      fetchMock.mockReset().mockResolvedValue(json({ status: 'not_set_up' }))
      el = await mount(ISIN, COPY)
      expect(el.querySelector('a')!.textContent).toBe('Configurá el asistente para analizar esta ON con IA.')
      document.body.innerHTML = ''
      fetchMock.mockReset().mockResolvedValue(json(NONE))
      el = await mount(ISIN, COPY)
      expect(text(el)).toContain('Usa tu asistente y tu cuota')
    })

    it('a partial copy falls back to the company words for what it leaves out', async () => {
      fetchMock.mockResolvedValue(json(READY))
      const el = await mount('MELI', { basedOn: 'Basado en los datos al' })
      expect(text(el)).toContain('Basado en los datos al 30 de junio de 2026')
      await click(button(el, 'Preguntar más'))
      expect(pendingAssistantQuestion()).toBe('Contame más del análisis de MELI.')
    })
  })
})
