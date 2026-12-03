/**
 * Characterization of GET /api/positions (odd/tasks/ai-assistant.md T2): the status and the whole JSON
 * body for a representative portfolio, the empty one and the cache hit, with the dependencies mocked.
 * It pins the route before its computation moves to src/lib/positions-payload.ts and must pass unchanged
 * after.
 */
import { describe, it, expect, vi, beforeAll, afterAll, beforeEach } from 'vitest'
import type { NextRequest } from 'next/server'

const h = vi.hoisted(() => ({ supabase: null as any, redis: null as any }))
vi.mock('@/lib/stock-splits', () => ({ loadSplits: async () => new Map() }))
vi.mock('@/lib/supabase-server', () => ({ createServiceClient: () => h.supabase }))
vi.mock('@/lib/api-auth', () => ({
  requireUser: async () => ({ supabase: h.supabase, user: { id: 'u1' } }),
  isAuthFailure: () => false,
}))
vi.mock('@/lib/redis', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/lib/redis')>()),
  getRedis: () => h.redis,
  ensureRedisConnected: async () => h.redis !== null,
}))
vi.mock('@/lib/yahoo-finance', () => ({
  fetchQuotesWithFallback: async () => new Map([['AAPL', { ticker: 'AAPL', price: 150, change: 1, changePercent: 0.01, previousClose: 149 }]]),
  fetchQuotes: async () => new Map(),
}))
vi.mock('@/lib/data912-client', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/lib/data912-client')>()),
  fetchONQuotesWithFallback: async () => new Map(),
}))
vi.mock('@/lib/currency', () => ({
  getDollarInfo: async (kind: string) => ({ rate: kind === 'mep' ? 1500 : 1600, asOf: '2026-10-21T20:00:00.000Z', source: 'cache' }),
}))

const { GET } = await import('../route')
const { ledgerSupabase, trade, movement } = await import('@/lib/__tests__/fixtures/ledger-supabase')

const req = new Request('http://test.local/api/positions') as unknown as NextRequest
const fxTrade = (over: Record<string, unknown> = {}) => trade({
  created_at: '2026-01-05T12:00:00Z', trade_currency: 'USD', trade_quantity: null, trade_price: null,
  trade_commission: null, fx_mep: 1000, fx_ccl: 1100, ...over,
})
async function get() {
  const res = await GET(req)
  return { status: res.status, body: await res.json() }
}

beforeAll(() => { vi.useFakeTimers({ toFake: ['Date'] }); vi.setSystemTime(new Date('2026-10-22T15:00:00Z')) })
afterAll(() => vi.useRealTimers())
beforeEach(() => { h.redis = null })

describe('GET /api/positions, as it is before the computation moves to the lib', () => {
  it('answers 200 with stocks, an ON, an unpriced ticker and the currency views', async () => {
    h.supabase = ledgerSupabase({
      transactions: [
        fxTrade({ quantity: 3 }),
        fxTrade({ operation: 'VENTA', quantity: 1, price: 105, date: '2026-01-06', created_at: '2026-01-06T12:00:00Z' }),
        fxTrade({ ticker: 'MISS', quantity: 5 }),
        fxTrade({ ticker: 'ONA', asset_type: 'ON', quantity: 4, price: 95 }),
      ],
      cash_movements: [movement({ amount: 1000 })],
      on_price_history: [{ ticker: 'ONA', price_date: '2026-01-20', close: 98 }],
      on_terms: [],
      on_payment_overrides: [],
      cedears: [],
    })

    const { status, body } = await get()

    expect(status).toBe(200)
    expect(body).toMatchInlineSnapshot(`
      {
        "currencies": {
          "estimated": true,
          "fx": {
            "ccl": 1600,
            "cclDate": "2026-10-21",
            "mep": 1500,
            "mepDate": "2026-10-21",
          },
          "positions": {
            "AAPL": {
              "avgCost": {
                "ARS": 110000,
                "CCL": 100,
                "MEP": 110,
              },
              "cost": {
                "ARS": 220000,
                "CCL": 200,
                "MEP": 220,
              },
              "costEstimated": false,
              "dayChange": {
                "ARS": 4752.475247524752,
                "CCL": 2.9702970297029703,
                "MEP": 3.1683168316831685,
              },
              "dayChangePct": 0.01,
              "estimated": true,
              "pnl": {
                "ARS": 260000,
                "CCL": 100,
                "MEP": 100,
              },
              "pnlPct": {
                "ARS": 1.1818181818181819,
                "CCL": 0.5,
                "MEP": 0.45454545454545453,
              },
              "price": {
                "ARS": 240000,
                "CCL": 150,
                "MEP": 160,
              },
              "source": "estimated",
              "value": {
                "ARS": 480000,
                "CCL": 300,
                "MEP": 320,
              },
            },
            "MISS": {
              "avgCost": {
                "ARS": 110000,
                "CCL": 100,
                "MEP": 110,
              },
              "cost": {
                "ARS": 550000,
                "CCL": 500,
                "MEP": 550,
              },
              "costEstimated": false,
              "dayChange": {
                "ARS": 0,
                "CCL": 0,
                "MEP": 0,
              },
              "dayChangePct": 0,
              "estimated": true,
              "pnl": {
                "ARS": 250000,
                "CCL": 0,
                "MEP": -16.66666666666663,
              },
              "pnlPct": {
                "ARS": 0.45454545454545453,
                "CCL": 0,
                "MEP": -0.030303030303030234,
              },
              "price": {
                "ARS": 160000,
                "CCL": 100,
                "MEP": 106.66666666666669,
              },
              "source": "estimated",
              "value": {
                "ARS": 800000,
                "CCL": 500,
                "MEP": 533.3333333333334,
              },
            },
            "ONA": {
              "avgCost": {
                "ARS": 95000,
                "CCL": 86.36363636363636,
                "MEP": 95,
              },
              "cost": {
                "ARS": 380000,
                "CCL": 345.45454545454544,
                "MEP": 380,
              },
              "costEstimated": false,
              "dayChange": {
                "ARS": 0,
                "CCL": 0,
                "MEP": 0,
              },
              "dayChangePct": 0,
              "estimated": false,
              "pnl": {
                "ARS": 208000,
                "CCL": 22.04545454545456,
                "MEP": 12,
              },
              "pnlPct": {
                "ARS": 0.5473684210526316,
                "CCL": 0.06381578947368426,
                "MEP": 0.031578947368421054,
              },
              "price": {
                "ARS": 147000,
                "CCL": 91.875,
                "MEP": 98,
              },
              "source": "mep",
              "value": {
                "ARS": 588000,
                "CCL": 367.5,
                "MEP": 392,
              },
            },
          },
          "totals": {
            "byClass": {
              "ons": {
                "openPnl": {
                  "ARS": 208000,
                  "CCL": 22.04545454545456,
                  "MEP": 12,
                },
                "realized": {
                  "ARS": 0,
                  "CCL": 0,
                  "MEP": 0,
                },
              },
              "stocks": {
                "openPnl": {
                  "ARS": 510000,
                  "CCL": 100,
                  "MEP": 83.33333333333337,
                },
                "realized": {
                  "ARS": 5500,
                  "CCL": 5,
                  "MEP": 5.5,
                },
              },
            },
            "cash": {
              "ARS": 1500000,
              "CCL": 937.5,
              "MEP": 1000,
            },
            "dayChange": {
              "ARS": 4752.475247524752,
              "CCL": 2.9702970297029703,
              "MEP": 3.1683168316831685,
            },
            "dayChangePct": {
              "ARS": 0.002550640848513189,
              "CCL": 0.0025506408485131893,
              "MEP": 0.0025506408485131893,
            },
            "invested": {
              "ARS": 1150000,
              "CCL": 1045.4545454545455,
              "MEP": 1150,
            },
            "ons": {
              "ARS": 588000,
              "CCL": 367.5,
              "MEP": 392,
            },
            "openPnl": {
              "ARS": 718000,
              "CCL": 122.0454545454545,
              "MEP": 95.33333333333348,
            },
            "openPnlPct": {
              "ARS": 0.6243478260869565,
              "CCL": 0.11673913043478257,
              "MEP": 0.08289855072463781,
            },
            "realized": {
              "ARS": 5500,
              "CCL": 5,
              "MEP": 5.5,
            },
            "stocks": {
              "ARS": 1280000,
              "CCL": 800,
              "MEP": 853.3333333333334,
            },
            "value": {
              "ARS": 3368000,
              "CCL": 2105,
              "MEP": 2245.3333333333335,
            },
          },
          "version": 1,
        },
        "lastRefresh": null,
        "onPositions": [
          {
            "avg_cost": 95,
            "current_price": 98,
            "day_change": 0,
            "day_change_pct": 0,
            "first_bought": "2026-01-05",
            "id": "ONA",
            "last_updated": "2026-01-05",
            "market_value": 392,
            "pnl": 12,
            "pnl_pct": 0.031578947368421054,
            "quantity": 4,
            "ticker": "ONA",
            "total_invested": 380,
            "user_id": "u1",
            "version": 0,
          },
        ],
        "positions": [
          {
            "avg_cost": 100,
            "current_price": 100,
            "day_change": 0,
            "day_change_pct": 0,
            "first_bought": "2026-01-05",
            "id": "MISS",
            "last_updated": "2026-01-05",
            "market_value": 500,
            "pnl": 0,
            "pnl_pct": 0,
            "quantity": 5,
            "ticker": "MISS",
            "total_invested": 500,
            "user_id": "u1",
            "version": 0,
          },
          {
            "avg_cost": 100,
            "current_price": 150,
            "day_change": 2,
            "day_change_pct": 0.01,
            "first_bought": "2026-01-05",
            "id": "AAPL",
            "last_updated": "2026-01-05",
            "market_value": 300,
            "pnl": 100,
            "pnl_pct": 0.5,
            "quantity": 2,
            "ticker": "AAPL",
            "total_invested": 200,
            "user_id": "u1",
            "version": 0,
          },
        ],
        "summary": {
          "best_performer": {
            "avg_cost": 100,
            "current_price": 150,
            "day_change": 2,
            "day_change_pct": 0.01,
            "first_bought": "2026-01-05",
            "id": "AAPL",
            "last_updated": "2026-01-05",
            "market_value": 300,
            "pnl": 100,
            "pnl_pct": 0.5,
            "quantity": 2,
            "ticker": "AAPL",
            "total_invested": 200,
            "user_id": "u1",
            "version": 0,
          },
          "cash": {
            "balance": 1000,
          },
          "day_pnl": 2,
          "day_pnl_pct": 0.0016806722689075631,
          "ons": {
            "day_pnl": 0,
            "day_pnl_pct": 0,
            "invested": 380,
            "market_value": 392,
            "pnl": 12,
            "pnl_pct": 0.031578947368421054,
            "positions_count": 1,
          },
          "open_pnl": 112,
          "open_pnl_pct": 0.1037037037037037,
          "positions_count": 3,
          "realized_pnl": 5,
          "realized_pnl_pct": 0.004629629629629629,
          "stocks": {
            "day_pnl": 2,
            "day_pnl_pct": 0.002506265664160401,
            "invested": 700,
            "market_value": 800,
            "pnl": 100,
            "pnl_pct": 0.14285714285714285,
            "positions_count": 2,
          },
          "total_invested": 1080,
          "total_market_value": 2192,
          "worst_performer": {
            "avg_cost": 100,
            "current_price": 100,
            "day_change": 0,
            "day_change_pct": 0,
            "first_bought": "2026-01-05",
            "id": "MISS",
            "last_updated": "2026-01-05",
            "market_value": 500,
            "pnl": 0,
            "pnl_pct": 0,
            "quantity": 5,
            "ticker": "MISS",
            "total_invested": 500,
            "user_id": "u1",
            "version": 0,
          },
        },
        "unpricedCount": 2,
        "unpricedTickers": [
          "MISS",
          "ONA",
        ],
      }
    `)
  })

  it('answers the cash-only summary of an empty portfolio', async () => {
    h.supabase = ledgerSupabase({ cash_movements: [movement({ amount: 300 })], cedears: [] })

    const { status, body } = await get()

    expect(status).toBe(200)
    expect(body).toMatchInlineSnapshot(`
      {
        "currencies": {
          "estimated": false,
          "fx": {
            "ccl": 1600,
            "cclDate": "2026-10-21",
            "mep": 1500,
            "mepDate": "2026-10-21",
          },
          "positions": {},
          "totals": {
            "byClass": {
              "ons": {
                "openPnl": {
                  "ARS": 0,
                  "CCL": 0,
                  "MEP": 0,
                },
                "realized": {
                  "ARS": 0,
                  "CCL": 0,
                  "MEP": 0,
                },
              },
              "stocks": {
                "openPnl": {
                  "ARS": 0,
                  "CCL": 0,
                  "MEP": 0,
                },
                "realized": {
                  "ARS": 0,
                  "CCL": 0,
                  "MEP": 0,
                },
              },
            },
            "cash": {
              "ARS": 450000,
              "CCL": 281.25,
              "MEP": 300,
            },
            "dayChange": {
              "ARS": 0,
              "CCL": 0,
              "MEP": 0,
            },
            "dayChangePct": {
              "ARS": 0,
              "CCL": 0,
              "MEP": 0,
            },
            "invested": {
              "ARS": 0,
              "CCL": 0,
              "MEP": 0,
            },
            "ons": {
              "ARS": 0,
              "CCL": 0,
              "MEP": 0,
            },
            "openPnl": {
              "ARS": 0,
              "CCL": 0,
              "MEP": 0,
            },
            "openPnlPct": {
              "ARS": 0,
              "CCL": 0,
              "MEP": 0,
            },
            "realized": {
              "ARS": 0,
              "CCL": 0,
              "MEP": 0,
            },
            "stocks": {
              "ARS": 0,
              "CCL": 0,
              "MEP": 0,
            },
            "value": {
              "ARS": 450000,
              "CCL": 281.25,
              "MEP": 300,
            },
          },
          "version": 1,
        },
        "lastRefresh": null,
        "onPositions": [],
        "positions": [],
        "summary": {
          "best_performer": null,
          "cash": {
            "balance": 300,
          },
          "day_pnl": 0,
          "day_pnl_pct": 0,
          "ons": {
            "day_pnl": 0,
            "day_pnl_pct": 0,
            "invested": 0,
            "market_value": 0,
            "pnl": 0,
            "pnl_pct": 0,
            "positions_count": 0,
          },
          "open_pnl": 0,
          "open_pnl_pct": 0,
          "positions_count": 0,
          "realized_pnl": 0,
          "realized_pnl_pct": 0,
          "stocks": {
            "day_pnl": 0,
            "day_pnl_pct": 0,
            "invested": 0,
            "market_value": 0,
            "pnl": 0,
            "pnl_pct": 0,
            "positions_count": 0,
          },
          "total_invested": 0,
          "total_market_value": 300,
          "worst_performer": null,
        },
      }
    `)
  })

  it('serves a cached summary with the last refresh and reads nothing', async () => {
    const log: string[] = []
    h.supabase = ledgerSupabase({}, log)
    const cached = { positions: [{ ticker: 'AAPL' }], onPositions: [], summary: { total_market_value: 1 }, unpricedCount: 0, unpricedTickers: [] }
    h.redis = { mget: async () => [JSON.stringify(cached), '2026-10-22T14:59:00.000Z', null, null] }

    const { status, body } = await get()

    expect(status).toBe(200)
    expect(body).toEqual({ ...cached, lastRefresh: '2026-10-22T14:59:00.000Z' })
    expect(log).toEqual([])
  })
})
