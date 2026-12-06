// odd/tasks/ai-experience.md S6, T8 design: the filter the model writes is validated, never trusted.
import { describe, it, expect } from 'vitest'
import { holdingsFilterSchema } from '../holdings-filter'

const ok = (v: unknown) => holdingsFilterSchema.safeParse(v).success

describe('holdingsFilterSchema', () => {
  it('accepts the design examples', () => {
    expect(ok({ kinds: ['cedear'], sectors: ['Tecnología'], label: 'CEDEARs tecnológicos' })).toBe(true)
    expect(ok({ period: '1m', maxChangePct: -0.1, sort: { key: 'change', dir: 'asc' }, label: 'Cayeron más de 10% este mes' })).toBe(true)
    expect(ok({})).toBe(true)
  })

  it.each([
    ['an unknown kind', { kinds: ['bond'] }],
    ['an unknown market', { markets: ['NYSE'] }],
    ['an unknown period', { period: '1y' }],
    ['a non-number bound', { minChangePct: '0.1' }],
    ['an infinite bound', { minPnlPct: Infinity }],
    ['an unknown sort key', { sort: { key: 'name', dir: 'asc' } }],
    ['a label over 80 characters', { label: 'x'.repeat(81) }],
    ['an empty sector', { sectors: [''] }],
    ['an extra key', { sql: 'drop table' }],
  ])('rejects %s', (_, v) => {
    expect(ok(v)).toBe(false)
  })
})
