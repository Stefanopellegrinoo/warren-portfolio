// odd/tasks/ai-experience.md S14, T10a: the period the holdings' change column reads (today, 1 week, 1 month, year to date).
// Changes are fractions (0.1 = 10 %), as HoldingRow.dayChangePct is.
import { describe, it, expect } from 'vitest'
import { PERIODS, PERIOD_LABEL, periodChange } from '../period'
import type { PositionInsight } from '@/lib/portfolio-insights'
import { row } from '@/components/resumen/__tests__/fixtures'

const insights: PositionInsight[] = [
  { ticker: 'DUK', sector: 'Servicios públicos', change1w: 0.01, change1m: -0.12, changeYtd: 0.05 },
  { ticker: 'AAPL', sector: 'Tecnología', change1w: 0.02, change1m: -0.02, changeYtd: null },
]
const duk = row({ ticker: 'DUK', dayChangePct: -0.005 })
const aapl = row({ ticker: 'AAPL', dayChangePct: 0.01 })
const unlisted = row({ ticker: 'NEW', dayChangePct: null })

describe('periodChange', () => {
  it('reads today from the row itself, with or without insights', () => {
    expect(periodChange(duk, 'day', insights)).toBe(-0.005)
    expect(periodChange(duk, 'day', [])).toBe(-0.005)
    expect(periodChange(unlisted, 'day', insights)).toBeNull()
  })

  it('reads 1 week, 1 month and the year from the insight of the same ticker', () => {
    expect(periodChange(duk, '1w', insights)).toBe(0.01)
    expect(periodChange(duk, '1m', insights)).toBe(-0.12)
    expect(periodChange(duk, 'ytd', insights)).toBe(0.05)
  })

  it('is null when the insight has no value or there is no insight for the ticker', () => {
    expect(periodChange(aapl, 'ytd', insights)).toBeNull()
    expect(periodChange(unlisted, '1w', insights)).toBeNull()
    expect(periodChange(duk, '1m', [])).toBeNull()
  })
})

describe('periods', () => {
  it('lists today, 1 week, 1 month and year to date, labelled as the column head shows them', () => {
    expect(PERIODS).toEqual(['day', '1w', '1m', 'ytd'])
    expect(PERIOD_LABEL).toEqual({ day: 'Hoy', '1w': '1 sem', '1m': '1 mes', ytd: 'en el año' })
  })
})
