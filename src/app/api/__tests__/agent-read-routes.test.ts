// S3 (odd/tasks/agent-cli.md): only five GET routes accept a personal agent token; every other
// route and method stays session only.
import { readFileSync, readdirSync } from 'node:fs'
import { join, relative } from 'node:path'
import { NextRequest, NextResponse } from 'next/server'
import { beforeEach, describe, expect, it, vi } from 'vitest'

const mockRequireUser = vi.fn()
vi.mock('@/lib/api-auth', () => ({
  requireUser: (...a: unknown[]) => mockRequireUser(...a),
  isAuthFailure: (r: object) => 'error' in r,
}))

import { GET as positionsGET } from '../positions/route'
import { GET as quoteGET } from '../quote/route'
import { GET as transactionsGET, POST as transactionsPOST } from '../transactions/route'
import { GET as closedGET } from '../transactions/closed/route'
import { GET as alertsGET, POST as alertsPOST } from '../price-alerts/route'
import { PATCH as alertPATCH, DELETE as alertDELETE } from '../price-alerts/[id]/route'

const API_DIR = join(__dirname, '..')
const req = (path: string, method = 'GET') =>
  new NextRequest(`http://localhost${path}`, {
    method,
    headers: { authorization: 'Bearer wpt_' + 'a'.repeat(43), 'content-type': 'application/json' },
    ...(method === 'GET' || method === 'DELETE' ? {} : { body: '{}' }),
  })
const params = { params: { id: '11111111-1111-1111-1111-111111111111' } }

beforeEach(() => {
  mockRequireUser.mockReset()
  mockRequireUser.mockResolvedValue({ error: NextResponse.json({ error: 'No autenticado' }, { status: 401 }) })
})

describe('token-enabled reads', () => {
  it.each([
    ['GET /api/positions', () => positionsGET(req('/api/positions'))],
    ['GET /api/quote', () => quoteGET(req('/api/quote?tickers=AAPL'))],
    ['GET /api/transactions', () => transactionsGET(req('/api/transactions'))],
    ['GET /api/transactions/closed', () => closedGET(req('/api/transactions/closed'))],
    ['GET /api/price-alerts', () => alertsGET(req('/api/price-alerts'))],
  ])('%s asks requireUser for agentRead', async (_name, call) => {
    const res = await call()
    expect(res.status).toBe(401)
    expect(mockRequireUser).toHaveBeenCalledTimes(1)
    expect(mockRequireUser).toHaveBeenCalledWith({ agentRead: true })
  })
})

describe('writes in the same files stay session only', () => {
  it.each([
    ['POST /api/transactions', () => transactionsPOST(req('/api/transactions', 'POST'))],
    ['POST /api/price-alerts', () => alertsPOST(req('/api/price-alerts', 'POST'))],
    ['PATCH /api/price-alerts/[id]', () => alertPATCH(req('/api/price-alerts/x', 'PATCH'), params)],
    ['DELETE /api/price-alerts/[id]', () => alertDELETE(req('/api/price-alerts/x', 'DELETE'), params)],
  ])('%s does not opt in', async (_name, call) => {
    const res = await call()
    expect(res.status).toBe(401)
    expect(mockRequireUser).toHaveBeenCalledTimes(1)
    expect(mockRequireUser.mock.calls[0][0]?.agentRead).not.toBe(true)
  })
})

describe('no other route opts in', () => {
  it('agentRead is passed once, in exactly the five S3 routes', () => {
    const routes = readdirSync(API_DIR, { recursive: true, encoding: 'utf8' })
      .filter(f => /(^|\/)route\.ts$/.test(f))
    const optIns = routes
      .flatMap(f => (readFileSync(join(API_DIR, f), 'utf8').match(/agentRead\s*:/g) ?? []).map(() => relative(API_DIR, join(API_DIR, f))))
      .sort()
    expect(optIns).toEqual([
      'positions/route.ts',
      'price-alerts/route.ts',
      'quote/route.ts',
      'transactions/closed/route.ts',
      'transactions/route.ts',
    ])
  })
})
