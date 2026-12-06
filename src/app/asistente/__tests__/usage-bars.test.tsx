// odd/tasks/ai-experience.md S8 (T4b): recharts arrives with the Estadísticas chart, never with the page (rendimiento S9).
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { createRoot } from 'react-dom/client'
import { act } from 'react-dom/test-utils'

const seen = { recharts: false }
;(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true
beforeEach(() => {
  vi.resetModules()
  seen.recharts = false
  vi.doMock('recharts', async (importOriginal) => { seen.recharts = true; return importOriginal() })
  vi.doMock('next/navigation', () => ({ useSearchParams: () => new URLSearchParams('tab=estadisticas'), useRouter: () => ({ replace: vi.fn() }) }))
  vi.doMock('sonner', () => ({ toast: { success: vi.fn(), error: vi.fn() } }))
})
afterEach(() => { vi.unstubAllGlobals(); document.body.innerHTML = '' })

describe('Estadísticas chart', () => {
  it('does not import recharts when the page code loads', async () => {
    await import('../page')
    expect(seen.recharts).toBe(false)
  })

  it('draws with recharts once the usage arrives, and keeps a text list of the days for screen readers', async () => {
    vi.stubGlobal('ResizeObserver', class { observe() {} unobserve() {} disconnect() {} })
    const usage = {
      totals: { questions: 1, calls: 2, inputTokens: 100, outputTokens: 20, costUsd: 0.002, listCostUsd: 0.002, estimated: true },
      byDay: [{ date: '2026-12-04', calls: 0, inputTokens: 0, outputTokens: 0, listCostUsd: 0 }, { date: '2026-12-05', calls: 2, inputTokens: 100, outputTokens: 20, listCostUsd: 0.002 }],
      byModel: [{ provider: 'anthropic', model: 'claude-x', calls: 2, inputTokens: 100, outputTokens: 20, costUsd: 0.002, listCostUsd: 0.002, estimated: true }],
    }
    vi.stubGlobal('fetch', vi.fn(async (url: string) => new Response(JSON.stringify(url === '/api/ai/usage' ? usage : { providers: [], settings: null }))))
    const { default: Page } = await import('../page')
    const el = document.createElement('div')
    document.body.appendChild(el)
    const root = createRoot(el)
    await act(async () => { root.render(<Page />) })

    await vi.waitFor(() => expect(el.querySelector('.recharts-responsive-container')).not.toBeNull())
    expect(seen.recharts).toBe(true)
    expect([...el.querySelectorAll('ul.sr-only li')].map(li => li.textContent)).toEqual(['05/12: 100 tokens de entrada, 20 de salida'])

    // S9: the Gasto toggle redraws the same chart with the cost series.
    const gasto = [...el.querySelectorAll<HTMLInputElement>('fieldset input[type="radio"]')].find(r => r.parentElement!.textContent === 'Gasto')!
    await act(async () => { gasto.click() })
    expect(el.querySelector('.recharts-responsive-container')).not.toBeNull()
    expect([...el.querySelectorAll('ul.sr-only li')].map(li => li.textContent)).toEqual(['05/12: < USD 0,01'])
    act(() => root.unmount())
  })
})
