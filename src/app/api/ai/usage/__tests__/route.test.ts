// @vitest-environment node
// odd/tasks/ai-experience.md S8, T4a: GET /api/ai/usage aggregates the caller's last 30 days of ai_usage rows
// (read under RLS) into totals, 30 zero-filled Argentina days and a by-model table.
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { NextResponse } from 'next/server'

const mockRequireUser = vi.fn()
vi.mock('@/lib/api-auth', () => ({ requireUser: (...a: unknown[]) => mockRequireUser(...a), isAuthFailure: (r: object) => 'error' in r }))
const mockConfigured = vi.fn()
vi.mock('@/lib/ai/crypto', () => ({ aiConfigured: () => mockConfigured() }))

type Row = Record<string, unknown>
let rows: Row[]
let ops: { table: string; cols?: string; eq: [string, unknown][]; gte: [string, string][]; order: [string, boolean][]; range?: [number, number] }[]
let dbError: unknown
// A supabase-js stand-in: select with eq and gte filters, order and range, applied like PostgREST (a response never
// carries more than 1000 rows, even without a range).
const db = {
  from(table: string) {
    const op = { table, cols: undefined as string | undefined, eq: [] as [string, unknown][], gte: [] as [string, string][], order: [] as [string, boolean][], range: undefined as [number, number] | undefined }
    const chain = {
      select: (c: string) => { op.cols = c; return chain },
      eq: (c: string, v: unknown) => { op.eq.push([c, v]); return chain },
      gte: (c: string, v: string) => { op.gte.push([c, v]); return chain },
      order: (c: string, o: { ascending: boolean }) => { op.order.push([c, o.ascending]); return chain },
      range: (a: number, b: number) => { op.range = [a, b]; return chain },
      then: (res: (v: unknown) => unknown, rej?: (e: unknown) => unknown) => {
        ops.push(op)
        if (dbError) return Promise.resolve({ data: null, error: dbError }).then(res, rej)
        let data = rows.filter(r => op.eq.every(([c, v]) => r[c] === v) && op.gte.every(([c, v]) => String(r[c]) >= v))
        for (const [c, asc] of op.order) if (!asc || data.some((r, i) => i && String(data[i - 1][c]) > String(r[c]))) data = [...data].sort((a, b) => (String(a[c]) < String(b[c]) ? -1 : String(a[c]) > String(b[c]) ? 1 : 0) * (asc ? 1 : -1))
        data = op.range ? data.slice(op.range[0], Math.min(op.range[1] + 1, op.range[0] + 1000)) : data.slice(0, 1000)
        return Promise.resolve({ data, error: null }).then(res, rej)
      },
    }
    return chain
  },
}
const { GET } = await import('../route')

// 2026-12-05 15:00 in Buenos Aires (UTC-3, no DST).
const NOW = new Date('2026-12-05T18:00:00.000Z')
const NO_PRICE = { costUsd: null, listCostUsd: null, estimated: false }
const row = (over: Row = {}): Row => ({ user_id: 'u1', provider: 'anthropic', model: 'claude-x', kind: 'answer', input_tokens: 100, output_tokens: 50, created_at: '2026-12-05T18:00:00.000Z', ...over })

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'] })
  vi.setSystemTime(NOW)
  rows = []
  ops = []
  dbError = null
  mockConfigured.mockReset().mockReturnValue(true)
  mockRequireUser.mockReset().mockImplementation(async () => ({ supabase: db, user: { id: 'u1' } }))
})
afterEach(() => vi.useRealTimers())

describe('GET /api/ai/usage', () => {
  it('401 without a session and touches nothing; requireUser is called without agentRead', async () => {
    mockRequireUser.mockResolvedValue({ error: NextResponse.json({ error: 'Tu sesión venció. Volvé a ingresar.' }, { status: 401 }) })
    expect((await GET()).status).toBe(401)
    expect(ops).toEqual([])
    expect(mockRequireUser.mock.calls.every(a => a.length === 0 || a[0] === undefined)).toBe(true)
  })

  it('503 without the master key, after auth, touching nothing', async () => {
    mockConfigured.mockReturnValue(false)
    const res = await GET()
    expect(res.status).toBe(503)
    expect(await res.json()).toEqual({ error: 'El asistente no está configurado.' })
    expect(ops).toEqual([])
  })

  it('a user with no rows gets zero totals, 30 zero days (oldest first, ending today in Argentina) and no models', async () => {
    const res = await GET()
    expect(res.status).toBe(200)
    const body = await res.json()
    expect(body.totals).toEqual({ questions: 0, calls: 0, inputTokens: 0, outputTokens: 0, costUsd: 0, listCostUsd: 0, estimated: false })
    expect(body.byModel).toEqual([])
    expect(body.byDay).toHaveLength(30)
    expect(body.byDay[0]).toEqual({ date: '2026-11-06', calls: 0, inputTokens: 0, outputTokens: 0, listCostUsd: 0 })
    expect(body.byDay[29]).toEqual({ date: '2026-12-05', calls: 0, inputTokens: 0, outputTokens: 0, listCostUsd: 0 })
    expect(body.byDay.map((d: { date: string }) => d.date)).toEqual([...body.byDay.map((d: { date: string }) => d.date)].sort())
  })

  it('reads the caller\'s rows of the last 30 Argentina days from ai_usage, with an explicit user filter', async () => {
    await GET()
    expect(ops).toEqual([{
      table: 'ai_usage',
      cols: 'provider, model, kind, input_tokens, output_tokens, cost_usd, list_cost_usd, cost_estimated, created_at',
      eq: [['user_id', 'u1']],
      gte: [['created_at', '2026-11-06T00:00:00-03:00']],
      // id breaks created_at ties, so a row never straddles two pages twice or not at all
      order: [['created_at', true], ['id', true]],
      range: [0, 999],
    }])
  })

  it('reads the window in pages of 1000 until a short page, so the row cap never truncates the totals', async () => {
    rows = Array.from({ length: 2500 }, (_, i) => row({ created_at: new Date(Date.parse('2026-12-05T10:00:00.000Z') + i * 1000).toISOString(), input_tokens: 2, output_tokens: 1 }))
    const body = await (await GET()).json()
    expect(body.totals).toEqual({ questions: 0, calls: 2500, inputTokens: 5000, outputTokens: 2500, costUsd: 0, listCostUsd: 0, estimated: false })
    expect(body.byModel).toEqual([{ provider: 'anthropic', model: 'claude-x', calls: 2500, inputTokens: 5000, outputTokens: 2500, costUsd: null, listCostUsd: null, estimated: false }])
    expect(ops.map(o => o.range)).toEqual([[0, 999], [1000, 1999], [2000, 2999]])
  })

  it('a window of exactly 1000 rows costs one extra empty page and counts every row once', async () => {
    rows = Array.from({ length: 1000 }, (_, i) => row({ created_at: new Date(Date.parse('2026-12-05T10:00:00.000Z') + i * 1000).toISOString() }))
    const { totals } = await (await GET()).json()
    expect(totals.calls).toBe(1000)
    expect(ops.map(o => o.range)).toEqual([[0, 999], [1000, 1999]])
  })

  // 51k fake rows: generous timeout, the full suite runs this file under load (L13)
  it('stops at 50 pages (50,000 rows)', { timeout: 30_000 }, async () => {
    rows = Array.from({ length: 51_000 }, (_, i) => row({ created_at: new Date(Date.parse('2026-12-01T00:00:00.000Z') + i * 1000).toISOString() }))
    const { totals } = await (await GET()).json()
    expect(ops).toHaveLength(50)
    expect(totals.calls).toBe(50_000)
  })

  it('a database failure on a later page is still the generic 500', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {})
    rows = Array.from({ length: 1500 }, () => row())
    const real = db.from.bind(db)
    let n = 0
    const spy = vi.spyOn(db, 'from').mockImplementation((t: string) => { if (++n === 2) dbError = { message: 'boom' }; return real(t) })
    const res = await GET()
    spy.mockRestore()
    expect(res.status).toBe(500)
  })

  it('totals: questions are the classifier rows, calls are all rows, tokens are summed', async () => {
    rows = [
      row({ kind: 'classifier', input_tokens: 10, output_tokens: 2 }),
      row({ kind: 'answer', input_tokens: 100, output_tokens: 50 }),
      row({ kind: 'answer', input_tokens: 200, output_tokens: 30 }),
      row({ kind: 'classifier', input_tokens: 11, output_tokens: 3 }),
      row({ user_id: 'u2', input_tokens: 9999, output_tokens: 9999 }),
    ]
    const { totals } = await (await GET()).json()
    expect(totals).toEqual({ questions: 2, calls: 4, inputTokens: 321, outputTokens: 85, costUsd: 0, listCostUsd: 0, estimated: false })
  })

  it('byDay buckets by the Argentina date, not the UTC one', async () => {
    rows = [
      row({ created_at: '2026-12-05T02:59:00.000Z', input_tokens: 1, output_tokens: 1 }), // 23:59 on Dec 4 in Buenos Aires
      row({ created_at: '2026-12-05T03:00:00.000Z', input_tokens: 10, output_tokens: 10 }), // 00:00 on Dec 5
      row({ created_at: '2026-12-05T03:01:00.000Z', input_tokens: 20, output_tokens: 20 }),
    ]
    const { byDay } = await (await GET()).json()
    expect(byDay.find((d: { date: string }) => d.date === '2026-12-04')).toEqual({ date: '2026-12-04', calls: 1, inputTokens: 1, outputTokens: 1, listCostUsd: 0 })
    expect(byDay.find((d: { date: string }) => d.date === '2026-12-05')).toEqual({ date: '2026-12-05', calls: 2, inputTokens: 30, outputTokens: 30, listCostUsd: 0 })
    expect(byDay.filter((d: { calls: number }) => d.calls > 0)).toHaveLength(2)
  })

  it('byDay keeps the zero days between used ones and the first and last day of the window', async () => {
    rows = [row({ created_at: '2026-11-06T03:00:00.000Z' }), row({ created_at: '2026-11-10T15:00:00.000Z' })]
    const { byDay } = await (await GET()).json()
    expect(byDay[0]).toMatchObject({ date: '2026-11-06', calls: 1 })
    expect(byDay[4]).toMatchObject({ date: '2026-11-10', calls: 1 })
    expect(byDay[1]).toEqual({ date: '2026-11-07', calls: 0, inputTokens: 0, outputTokens: 0, listCostUsd: 0 })
    expect(byDay).toHaveLength(30)
  })

  it('a row outside the 30 days is ignored (the database filter and the buckets agree)', async () => {
    rows = [row({ created_at: '2026-11-05T20:00:00.000Z' }), row({ created_at: '2026-12-05T18:00:00.000Z' })]
    const { totals } = await (await GET()).json()
    expect(totals.calls).toBe(1)
  })

  it('byModel groups by provider and model and sorts by total tokens, descending', async () => {
    rows = [
      row({ provider: 'anthropic', model: 'small', input_tokens: 10, output_tokens: 5 }),
      row({ provider: 'opencode-go', model: 'kimi-k3', input_tokens: 1000, output_tokens: 500 }),
      row({ provider: 'opencode-go', model: 'kimi-k3', kind: 'classifier', input_tokens: 200, output_tokens: 3 }),
      row({ provider: 'anthropic', model: 'big', input_tokens: 60, output_tokens: 40 }),
      row({ provider: 'opencode-go', model: 'small', input_tokens: 1, output_tokens: 1 }),
    ]
    const { byModel } = await (await GET()).json()
    expect(byModel).toEqual([
      { provider: 'opencode-go', model: 'kimi-k3', calls: 2, inputTokens: 1200, outputTokens: 503, ...NO_PRICE },
      { provider: 'anthropic', model: 'big', calls: 1, inputTokens: 60, outputTokens: 40, ...NO_PRICE },
      { provider: 'anthropic', model: 'small', calls: 1, inputTokens: 10, outputTokens: 5, ...NO_PRICE },
      { provider: 'opencode-go', model: 'small', calls: 1, inputTokens: 1, outputTokens: 1, ...NO_PRICE },
    ])
  })

  describe('cost (S9)', () => {
    const priced = (over: Row = {}) => row({ cost_usd: 0, list_cost_usd: 0.5, cost_estimated: false, ...over })

    it('totals sum the charged and list cost of the priced rows; byDay sums the list cost', async () => {
      rows = [
        priced({ cost_usd: 0.25, list_cost_usd: 1 }),
        priced({ cost_usd: 0, list_cost_usd: 0.5, created_at: '2026-12-04T18:00:00.000Z' }),
        row(), // no price: adds nothing
        row({ user_id: 'u2', cost_usd: 99, list_cost_usd: 99, cost_estimated: true }),
      ]
      const { totals, byDay } = await (await GET()).json()
      expect(totals).toMatchObject({ calls: 3, costUsd: 0.25, listCostUsd: 1.5, estimated: false })
      expect(byDay.at(-1)).toMatchObject({ date: '2026-12-05', calls: 2, listCostUsd: 1 })
      expect(byDay.at(-2)).toMatchObject({ date: '2026-12-04', calls: 1, listCostUsd: 0.5 })
      expect(byDay.at(-3)).toMatchObject({ calls: 0, listCostUsd: 0 })
    })

    it('estimated is true when any summed row was estimated, in the totals and per model, and only there', async () => {
      rows = [
        priced({ provider: 'opencode-go', model: 'kimi-k3' }),
        priced({ provider: 'anthropic', model: 'claude-sonnet-5-5', cost_usd: 0.007, list_cost_usd: 0.007, cost_estimated: true }),
        priced({ provider: 'anthropic', model: 'claude-sonnet-5-5', cost_usd: 0.003, list_cost_usd: 0.003, cost_estimated: true }),
      ]
      const { totals, byModel } = await (await GET()).json()
      expect(totals.estimated).toBe(true)
      const by = (m: string) => byModel.find((x: { model: string }) => x.model === m)
      expect(by('claude-sonnet-5-5')).toMatchObject({ costUsd: 0.01, listCostUsd: 0.01, estimated: true })
      expect(by('kimi-k3')).toMatchObject({ costUsd: 0, listCostUsd: 0.5, estimated: false })
    })

    it('a model with no priced row has null costs ("sin precio"); a model with one priced row among unpriced ones has numbers', async () => {
      rows = [
        row({ model: 'unpriced' }), row({ model: 'unpriced' }),
        row({ model: 'mixed' }), priced({ model: 'mixed', cost_usd: 0.1, list_cost_usd: 0.2 }),
      ]
      const { byModel } = await (await GET()).json()
      expect(byModel.find((m: { model: string }) => m.model === 'unpriced')).toMatchObject({ costUsd: null, listCostUsd: null, estimated: false })
      expect(byModel.find((m: { model: string }) => m.model === 'mixed')).toMatchObject({ costUsd: 0.1, listCostUsd: 0.2 })
    })

    it('a model priced only on the list column has a null charged cost, and the other way round', async () => {
      rows = [row({ model: 'a', cost_usd: null, list_cost_usd: 0.4 }), row({ model: 'b', cost_usd: 0.4, list_cost_usd: null })]
      const { byModel } = await (await GET()).json()
      expect(byModel.find((m: { model: string }) => m.model === 'a')).toMatchObject({ costUsd: null, listCostUsd: 0.4 })
      expect(byModel.find((m: { model: string }) => m.model === 'b')).toMatchObject({ costUsd: 0.4, listCostUsd: null })
    })

    it('sums are rounded to 6 decimals (no float noise), also when the database returns numeric as a string', async () => {
      rows = [priced({ cost_usd: 0.1, list_cost_usd: 0.1 }), priced({ cost_usd: 0.2, list_cost_usd: '0.2' }), priced({ cost_usd: 0.0000004, list_cost_usd: 0.1234567 })]
      const { totals, byDay, byModel } = await (await GET()).json()
      expect(totals.costUsd).toBe(0.3)
      expect(totals.listCostUsd).toBe(0.423457)
      expect(byDay.at(-1).listCostUsd).toBe(0.423457)
      expect(byModel[0]).toMatchObject({ costUsd: 0.3, listCostUsd: 0.423457 })
    })

    it('a garbage cost (negative, not numeric) counts as no price rather than corrupting the sums', async () => {
      rows = [priced({ cost_usd: 0.1, list_cost_usd: 0.1 }), row({ cost_usd: -5, list_cost_usd: 'abc' }), row({ cost_usd: NaN, list_cost_usd: Infinity })]
      const { totals } = await (await GET()).json()
      expect(totals).toMatchObject({ calls: 3, costUsd: 0.1, listCostUsd: 0.1 })
    })
  })

  it('the response carries exactly the contract\'s fields: no ids, no chat ids, no user ids', async () => {
    rows = [row()]
    const body = await (await GET()).json()
    expect(Object.keys(body).sort()).toEqual(['byDay', 'byModel', 'totals'])
    expect(JSON.stringify(body)).not.toContain('u1')
  })

  it('a database failure is a generic 500 that leaks nothing', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {})
    dbError = { message: 'relation "ai_usage" does not exist' }
    const res = await GET()
    expect(res.status).toBe(500)
    expect(await res.text()).not.toContain('relation')
  })
})
