// Anthropic list prices, US dollars per 1M tokens (odd/tasks/ai-experience.md S9).
// Source: https://platform.claude.com/docs/en/about-claude/pricing, read 2026-12-06.
// Anthropic's API reports tokens, never cost, so a Claude call's cost is an estimate from this table.
// ponytail: input/output only (the assistant sends no cache_control); add the cache multipliers if prompt caching is turned on.

type Price = readonly [input: number, output: number]

/** Keyed by `<family>-<major>[.<minor>]`, as parsed from the model id. */
const PRICES: Record<string, Price> = {
  'opus-5.5': [4, 20],
  'opus-5': [5, 25],
  'opus-4.8': [5, 25],
  'opus-4.7': [5, 25],
  'opus-4.6': [5, 25],
  'opus-4.5': [5, 25],
  'opus-4.1': [15, 75],
  'opus-4': [15, 75],
  'sonnet-5.5': [2, 10],
  'sonnet-5': [2, 10],
  'sonnet-4.6': [3, 15],
  'sonnet-4.5': [3, 15],
  'sonnet-4': [3, 15],
  'haiku-5.5': [0.1, 0.5],
  'haiku-4.5': [1, 5],
  'fable-5.2': [8, 40],
  'fable-5.1': [10, 50],
  'fable-5': [10, 50],
  'mythos-5.2': [8, 40],
  'mythos-5.1': [10, 50],
  'mythos-5': [10, 50],
}

/** Haiku 5.5 charges more when a call's input exceeds this many tokens (the whole call, both sides). */
const HAIKU_55_LONG_INPUT = 100_000
const HAIKU_55_LONG_PRICE: Price = [0.5, 2.5]

// `claude-sonnet-5-5`, `claude-sonnet-4-5-20250929`, `claude-opus-4`: the minor is at most 2 digits, so an 8-digit date never reads as one.
const MODEL_ID = /^claude-([a-z]+)-(\d+)(?:-(\d{1,2}))?(?:-\d{8})?$/

/** The estimated cost in dollars of one call, rounded to 6 decimals, or null when the model is not in the table. */
export function anthropicCost(model: string, inputTokens: number, outputTokens: number): number | null {
  const m = typeof model === 'string' ? MODEL_ID.exec(model) : null
  if (!m) return null
  const key = `${m[1]}-${m[2]}${m[3] === undefined ? '' : `.${m[3]}`}`
  let price = Object.hasOwn(PRICES, key) ? PRICES[key] : undefined
  if (!price) return null
  if (key === 'haiku-5.5' && inputTokens > HAIKU_55_LONG_INPUT) price = HAIKU_55_LONG_PRICE
  return Math.round(inputTokens * price[0] + outputTokens * price[1]) / 1e6
}
