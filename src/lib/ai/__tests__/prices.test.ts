// odd/tasks/ai-experience.md S9, T5a: Anthropic list prices per 1M tokens and the cost of a call.
import { describe, it, expect } from 'vitest'
import { anthropicCost } from '../prices'

// Every row of the S9 table: [model id, input $/1M, output $/1M]. 1M input + 1M output tokens costs input + output.
const TABLE: [string, number, number][] = [
  ['claude-opus-5-5', 4, 20],
  ['claude-opus-5', 5, 25],
  ['claude-opus-4-8', 5, 25],
  ['claude-opus-4-7', 5, 25],
  ['claude-opus-4-6', 5, 25],
  ['claude-opus-4-5', 5, 25],
  ['claude-opus-4-1', 15, 75],
  ['claude-opus-4', 15, 75],
  ['claude-sonnet-5-5', 2, 10],
  ['claude-sonnet-5', 2, 10],
  ['claude-sonnet-4-6', 3, 15],
  ['claude-sonnet-4-5', 3, 15],
  ['claude-sonnet-4', 3, 15],
  ['claude-haiku-4-5', 1, 5],
  ['claude-fable-5-2', 8, 40],
  ['claude-fable-5-1', 10, 50],
  ['claude-fable-5', 10, 50],
  ['claude-mythos-5-2', 8, 40],
  ['claude-mythos-5-1', 10, 50],
  ['claude-mythos-5', 10, 50],
]

describe('anthropicCost', () => {
  it.each(TABLE)('%s: %d / %d per 1M tokens', (model, input, output) => {
    expect(anthropicCost(model, 1_000_000, 0)).toBe(input)
    expect(anthropicCost(model, 0, 1_000_000)).toBe(output)
    expect(anthropicCost(model, 1_000_000, 1_000_000)).toBe(input + output)
  })

  it('claude-haiku-5-5: 0.10 / 0.50 per 1M tokens (its own tier test below: 1M input would be the long tier)', () => {
    expect(anthropicCost('claude-haiku-5-5', 100_000, 0)).toBe(0.01)
    expect(anthropicCost('claude-haiku-5-5', 0, 1_000_000)).toBe(0.5)
  })

  it('ignores an 8-digit date suffix, with and without a minor version', () => {
    expect(anthropicCost('claude-sonnet-4-5-20250929', 1_000_000, 0)).toBe(3)
    expect(anthropicCost('claude-opus-4-1-20250805', 1_000_000, 0)).toBe(15)
    expect(anthropicCost('claude-opus-4-20250514', 1_000_000, 0)).toBe(15)
    expect(anthropicCost('claude-haiku-4-5-20251001', 0, 1_000_000)).toBe(5)
  })

  it('`claude-opus-4` is Opus 4, not Opus 4.x', () => {
    expect(anthropicCost('claude-opus-4', 1_000_000, 0)).toBe(15)
    expect(anthropicCost('claude-opus-4-5', 1_000_000, 0)).toBe(5)
  })

  it.each([
    'gpt-4o', 'kimi-k3', '', 'claude', 'claude-opus', 'claude-opus-9', 'claude-opus-4-9', 'claude-sonnet-3-5', 'claude-3-5-sonnet-20241022',
    'claude-unknown-5', 'claude-sonnet-5-5-extra', 'claude-sonnet-5-5-2025', 'claude-sonnet-5-5-202509291', 'claude-sonnet-5-123', 'xclaude-sonnet-5', 'claude-sonnet-5\n', '../../claude-sonnet-5', 'CLAUDE-SONNET-5-5 ',
  ])('%j is unknown: null', model => {
    expect(anthropicCost(model, 1000, 1000)).toBeNull()
  })

  it('a non-string model is unknown', () => {
    expect(anthropicCost(undefined as unknown as string, 1, 1)).toBeNull()
    expect(anthropicCost(null as unknown as string, 1, 1)).toBeNull()
  })

  it('Haiku 5.5 costs 0.50 / 2.50 per 1M when the input exceeds 100,000 tokens (both sides), 0.10 / 0.50 up to it', () => {
    expect(anthropicCost('claude-haiku-5-5', 100_000, 1_000_000)).toBe(0.01 + 0.5)
    expect(anthropicCost('claude-haiku-5-5', 100_001, 0)).toBe(0.050001)
    expect(anthropicCost('claude-haiku-5-5', 200_000, 1_000_000)).toBe(0.1 + 2.5)
    expect(anthropicCost('claude-haiku-5-5-20260101', 200_000, 0)).toBe(0.1)
  })

  it('only Haiku 5.5 has a long-input tier', () => {
    expect(anthropicCost('claude-haiku-4-5', 500_000, 0)).toBe(0.5)
    expect(anthropicCost('claude-sonnet-5-5', 500_000, 0)).toBe(1)
  })

  it('rounds to 6 decimals', () => {
    // 1 input token of Sonnet 5.5 = 2e-6; 3 output tokens of Sonnet 4.5 = 45e-6
    expect(anthropicCost('claude-sonnet-5-5', 1, 0)).toBe(0.000002)
    expect(anthropicCost('claude-sonnet-4-5', 0, 3)).toBe(0.000045)
    // 0.1/1M per token: 3 tokens = 3e-7, rounds to 0; 5 tokens = 5e-7, rounds to 1e-6
    expect(anthropicCost('claude-haiku-5-5', 3, 0)).toBe(0)
    expect(anthropicCost('claude-haiku-5-5', 5, 0)).toBe(0.000001)
    expect(anthropicCost('claude-opus-4-5', 12_345, 6_789)).toBe(0.23145)
  })

  it('zero tokens cost 0 for a known model', () => {
    expect(anthropicCost('claude-opus-5', 0, 0)).toBe(0)
  })
})
