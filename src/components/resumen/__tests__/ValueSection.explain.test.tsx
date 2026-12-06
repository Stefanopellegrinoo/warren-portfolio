// odd/tasks/ai-experience.md T6 (S5): "Explicar" on each figure of the Resumen's value section.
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

import ValueSection from '../ValueSection'
import { clearAssistantQuestion, pendingAssistantQuestion } from '@/components/assistant/open-state'
import { headlineDefinition } from '@/lib/ai/explain'
import type { Headline } from '@/lib/resumen/currency'

;(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true
afterEach(() => { document.body.innerHTML = ''; localStorage.clear(); clearAssistantQuestion() })

const figures: Headline = {
  prefix: 'US$', total: 2_440, dayPnl: 30, dayPnlPct: 0.0375, openPnl: -1500.5, openPnlPct: -0.01,
  realized: 12.5, realizedLabel: 'Realizado, con dividendos y cupones', capital: 960,
}

const question = (label: string, shown: string, definition: string) =>
  `Explicame ${label}: ${shown}. En Warren se calcula así: ${definition.replace(/\.$/, '')}. ¿De dónde sale en mi cartera?`

async function mount(f: Headline, explain?: { hasViews: boolean; currency: 'ARS' | 'MEP' | 'CCL' }) {
  const el = document.createElement('div')
  document.body.appendChild(el)
  await act(async () => { createRoot(el).render(<ValueSection figures={f} explain={explain} />) })
  const ask = async (label: string) => {
    await act(async () => { el.querySelector<HTMLButtonElement>(`button[aria-label="Explicar ${label}"]`)!.click() })
    return pendingAssistantQuestion()
  }
  return { el, ask }
}

describe('ValueSection: Explicar', () => {
  it('has a button per figure, named "Explicar <etiqueta>"', async () => {
    const { el } = await mount(figures, { hasViews: true, currency: 'CCL' })
    expect([...el.querySelectorAll('button')].map(b => b.getAttribute('aria-label'))).toEqual([
      'Explicar Valor de la cartera', 'Explicar Resultado de hoy', 'Explicar Resultado abierto',
      'Explicar Realizado, con dividendos y cupones', 'Explicar Costo + caja',
    ])
  })

  it('with currency views: the question carries the value shown with its currency and the definition of that currency', async () => {
    const { ask } = await mount({ ...figures, prefix: 'US$' }, { hasViews: true, currency: 'CCL' })
    expect(await ask('Valor de la cartera')).toBe(question('Valor de la cartera', 'US$ 2.440,00', headlineDefinition('total', true, 'CCL')))
    expect(await ask('Resultado de hoy')).toBe(question('Resultado de hoy', 'US$ +30,00 (+3,75 %)', headlineDefinition('day', true, 'CCL')))
    expect(await ask('Resultado abierto')).toBe(question('Resultado abierto', 'US$ −1.500,50 (−1,00 %)', headlineDefinition('open', true, 'CCL')))
    expect(await ask('Realizado, con dividendos y cupones')).toBe(question('Realizado, con dividendos y cupones', 'US$ +12,50', headlineDefinition('realized', true, 'CCL')))
    expect(await ask('Costo + caja')).toBe(question('Costo + caja', 'US$ 960,00', headlineDefinition('capital', true, 'CCL')))
  })

  it('in pesos the shown value says so', async () => {
    const { ask } = await mount({ ...figures, prefix: '$', total: 2_440_000 }, { hasViews: true, currency: 'ARS' })
    expect(await ask('Valor de la cartera')).toBe(question('Valor de la cartera', '$ 2.440.000,00', headlineDefinition('total', true, 'ARS')))
  })

  it('without currency views: the dollar definitions and the realized label of that branch', async () => {
    const { ask } = await mount({ ...figures, realizedLabel: 'Resultado realizado' }, { hasViews: false, currency: 'MEP' })
    expect(await ask('Resultado realizado')).toBe(question('Resultado realizado', 'US$ +12,50', headlineDefinition('realized', false, 'MEP')))
    expect(await ask('Resultado de hoy')).toBe(question('Resultado de hoy', 'US$ +30,00 (+3,75 %)', headlineDefinition('day', false, 'MEP')))
  })

  it('a fall says so with its sign', async () => {
    const { ask } = await mount({ ...figures, dayPnl: -30, dayPnlPct: -0.0375 }, { hasViews: true, currency: 'MEP' })
    expect(await ask('Resultado de hoy')).toContain('US$ −30,00 (−3,75 %)')
  })

  it('every question fits the assistant\'s box', async () => {
    const { ask } = await mount(figures, { hasViews: true, currency: 'CCL' })
    for (const l of ['Valor de la cartera', 'Resultado de hoy', 'Resultado abierto', 'Realizado, con dividendos y cupones', 'Costo + caja']) expect((await ask(l))!.length).toBeLessThanOrEqual(4000)
  })

  it('without `explain` the section is as it was: no buttons', () => {
    expect(renderToStaticMarkup(<ValueSection figures={figures} />)).not.toContain('<button')
  })
})
