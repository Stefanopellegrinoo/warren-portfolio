import { z } from 'zod'

// S6 (odd/tasks/ai-experience.md, "Phase B design, T8"): the filter the model writes for "buscar en lenguaje natural".
// POST /api/ai/filter validates the model's JSON with this schema; the holdings UI applies it to the user's rows, so
// every number shown stays Warren's. Every ratio is a FRACTION (0.1 = 10 %): change, P&L and weight alike.

export const FILTER_PERIODS = ['day', '1w', '1m', 'ytd'] as const
export type FilterPeriod = (typeof FILTER_PERIODS)[number]

const fraction = z.number().min(-10).max(10) // z.number() already rejects NaN and Infinity (zod 4)

export const holdingsFilterSchema = z
  .object({
    kinds: z.array(z.enum(['stock', 'cedear', 'on'])).max(3).optional(),
    markets: z.array(z.enum(['BCBA', 'US'])).max(2).optional(),
    /** Spanish sector names, each one of the sectors the user holds today (the route checks membership). */
    sectors: z.array(z.string().min(1).max(60)).max(20).optional(),
    /** The window minChangePct / maxChangePct apply to; 'day' when absent. */
    period: z.enum(FILTER_PERIODS).optional(),
    minChangePct: fraction.optional(),
    maxChangePct: fraction.optional(),
    minPnlPct: fraction.optional(),
    maxPnlPct: fraction.optional(),
    minWeightPct: fraction.optional(),
    maxWeightPct: fraction.optional(),
    sort: z.object({ key: z.enum(['value', 'weight', 'change', 'pnlPct']), dir: z.enum(['asc', 'desc']) }).strict().optional(),
    /** A short Spanish summary of the filter, shown as a chip; it must also pass the output rail. */
    label: z.string().min(1).max(80).optional(),
  })
  .strict()

export type HoldingsFilter = z.infer<typeof holdingsFilterSchema>

/** One held position's extra data for the filter (GET /api/portfolio/insights). Changes are fractions; null = unknown. */
export interface PositionInsight {
  ticker: string
  sector: string | null
  change1w: number | null
  change1m: number | null
  changeYtd: number | null
}
