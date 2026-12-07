// odd/tasks/ai-experience.md S14, T10a: the period control above the holdings, a segmented radio group without AI.
import { describe, it, expect, vi, afterEach } from 'vitest'
import { createRoot, type Root } from 'react-dom/client'
import { act } from 'react-dom/test-utils'
import PeriodControl from '../PeriodControl'
import type { Period } from '@/lib/resumen/period'

;(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true

let root: Root | null = null
afterEach(() => { act(() => root?.unmount()); root = null; document.body.innerHTML = '' })

function setup(props: { period?: Period; loading?: boolean; error?: boolean } = {}) {
  const onChange = vi.fn()
  const onRetry = vi.fn()
  const el = document.createElement('div')
  document.body.appendChild(el)
  root = createRoot(el)
  act(() => root!.render(<PeriodControl period={props.period ?? 'day'} loading={!!props.loading} error={!!props.error} onChange={onChange} onRetry={onRetry} />))
  const radios = () => [...el.querySelectorAll<HTMLInputElement>('input[type="radio"]')]
  return { el, onChange, onRetry, radios }
}

describe('PeriodControl', () => {
  it('is a radio group named for the change column, with the four periods in order', () => {
    const { el, radios } = setup()
    expect(el.querySelector('fieldset legend')?.textContent).toBe('Período de la variación')
    expect(radios().map(r => r.value)).toEqual(['day', '1w', '1m', 'ytd'])
    expect([...el.querySelectorAll('label')].map(l => l.textContent)).toEqual(['Hoy', '1 sem', '1 mes', 'En el año'])
  })

  it('checks the current period', () => {
    const { radios } = setup({ period: '1m' })
    expect(radios().map(r => r.checked)).toEqual([false, false, true, false])
  })

  it('reports the period the user picks', () => {
    const { radios, onChange } = setup()
    act(() => radios()[3].click())
    expect(onChange).toHaveBeenCalledWith('ytd')
  })

  it('says nothing while idle: no status line, no retry', () => {
    const { el } = setup({ period: '1w' })
    expect(el.querySelector('[role="status"]')?.textContent ?? '').toBe('')
    expect(el.querySelector('button')).toBeNull()
  })

  it('loading: a polite status line, the radios stay usable', () => {
    const { el, radios } = setup({ period: '1w', loading: true })
    const status = el.querySelector('[role="status"]')!
    expect(status.textContent).toBe('Cargando la variación…')
    expect(radios().every(r => !r.disabled)).toBe(true)
  })

  it('error: a quiet line with Reintentar, which asks again', () => {
    const { el, onRetry } = setup({ period: '1w', error: true })
    expect(el.querySelector('[role="status"]')!.textContent).toContain('No se pudo leer la variación.')
    const retry = [...el.querySelectorAll('button')].find(b => b.textContent === 'Reintentar')!
    expect(retry.className).toContain('max-[819px]:min-h-11')
    act(() => retry.click())
    expect(onRetry).toHaveBeenCalledTimes(1)
  })
})
