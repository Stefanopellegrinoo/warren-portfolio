import type { PositionInsight } from '@/lib/portfolio-insights'
import type { HoldingRow } from './holdings'

// odd/tasks/ai-experience.md S14, T10a: the period the holdings' change column reads. Changes are FRACTIONS (0.1 = 10 %),
// as HoldingRow.dayChangePct is.

export const PERIODS = ['day', '1w', '1m', 'ytd'] as const
export type Period = (typeof PERIODS)[number]

export const PERIOD_LABEL: Record<Period, string> = { day: 'Hoy', '1w': '1 sem', '1m': '1 mes', ytd: 'en el año' }

const FIELD = { '1w': 'change1w', '1m': 'change1m', ytd: 'changeYtd' } as const

/** The row's change over the period (a fraction), or null when unknown. 'day' is the row's own; the rest come from the insights. */
export function periodChange(row: HoldingRow, period: Period, insights: PositionInsight[]): number | null {
  if (period === 'day') return row.dayChangePct
  return insights.find(i => i.ticker === row.ticker)?.[FIELD[period]] ?? null
}
