import { describe, it, expect } from 'vitest'
import { activeHref, NAV_ITEMS, PERSONAL_ITEMS } from '../nav'

describe('NAV_ITEMS', () => {
  it('lists the approved menu in order', () => {
    expect(NAV_ITEMS.map(i => [i.label, i.href])).toEqual([
      ['Resumen', '/dashboard'],
      ['Mercado', '/mercado'],
      ['Gráficos', '/trading'],
      ['Operaciones', '/history'],
      ['Rendimiento', '/statistics'],
      ['Obligaciones negociables', '/ons/mi-cartera'],
      ['Estrategias y alertas', '/strategies'],
    ])
    expect(PERSONAL_ITEMS.map(i => [i.label, i.href])).toEqual([['Gastos', '/cashflow'], ['Agentes de IA', '/agentes'], ['Asistente IA', '/asistente']])
  })
})

describe('activeHref', () => {
  // odd/tasks/ux-ons-y-operaciones.md S1: the ONs entry opens Mis ONs and stays active on every /ons page.
  it('keeps the ONs entry active on every ONs page, the explorer included', () => {
    expect(activeHref('/ons')).toBe('/ons/mi-cartera')
    expect(activeHref('/ons/mi-cartera')).toBe('/ons/mi-cartera')
    expect(activeHref('/ons/AL30')).toBe('/ons/mi-cartera')
  })

  it('marks a section as active for its subpages', () => {
    expect(activeHref('/ons/carteras/abc')).toBe('/ons/mi-cartera')
    expect(activeHref('/strategies/1/performance')).toBe('/strategies')
  })

  it('matches exact routes', () => {
    expect(activeHref('/dashboard')).toBe('/dashboard')
    expect(activeHref('/cashflow')).toBe('/cashflow')
  })

  // odd/tasks/agent-cli.md S1: the tokens page is in the menu.
  it('marks the AI agents entry on its page', () => {
    expect(activeHref('/agentes')).toBe('/agentes')
    expect(activeHref('/agentesx')).toBeNull()
  })

  // odd/tasks/ai-assistant.md S1: the assistant settings page is in the menu, next to Agentes de IA.
  it('marks the AI assistant entry on its page', () => {
    expect(activeHref('/asistente')).toBe('/asistente')
    expect(activeHref('/asistentex')).toBeNull()
  })

  it('returns null outside the menu and for lookalike prefixes', () => {
    expect(activeHref('/auth/login')).toBeNull()
    expect(activeHref('/onsx')).toBeNull()
    // odd/tasks/asset-page.md S1: the asset page is reached by search and links, not by the menu.
    expect(activeHref('/activo/MELI')).toBeNull()
  })
})
