// @vitest-environment node
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest'
import { execFile } from 'node:child_process'
import { createServer, type IncomingMessage, type Server } from 'node:http'
import type { AddressInfo } from 'node:net'
import path from 'node:path'

const BIN = path.resolve(__dirname, '../bin/warren.mjs')

type Seen = { method?: string; url?: string; auth?: string; accept?: string }
type Reply = { status: number; body: unknown }

let server: Server
let baseUrl: string
let seen: Seen[]
let reply: (req: IncomingMessage) => Reply

beforeAll(async () => {
  server = createServer((req, res) => {
    seen.push({ method: req.method, url: req.url, auth: req.headers.authorization, accept: req.headers.accept })
    const { status, body } = reply(req)
    res.writeHead(status, { 'Content-Type': 'application/json' })
    res.end(JSON.stringify(body))
  })
  await new Promise<void>(resolve => server.listen(0, '127.0.0.1', resolve))
  baseUrl = `http://127.0.0.1:${(server.address() as AddressInfo).port}`
})

afterAll(() => new Promise<void>(resolve => server.close(() => resolve())))

beforeEach(() => {
  seen = []
  reply = () => ({ status: 200, body: {} })
})

function run(args: string[], env: Record<string, string | undefined> = {}) {
  const fullEnv: Record<string, string | undefined> = { PATH: process.env.PATH, WARREN_TOKEN: 'wpt_test', WARREN_URL: baseUrl + '/', ...env }
  for (const k of Object.keys(fullEnv)) if (fullEnv[k] === undefined) delete fullEnv[k]
  return new Promise<{ code: number; stdout: string; stderr: string }>(resolve => {
    execFile(process.execPath, [BIN, ...args], { env: fullEnv as NodeJS.ProcessEnv }, (err, stdout, stderr) => {
      resolve({ code: err ? Number(err.code) : 0, stdout, stderr })
    })
  })
}

const pretty = (v: unknown) => JSON.stringify(v, null, 2) + '\n'

const POSITIONS = {
  positions: [{ ticker: 'AAPL' }],
  onPositions: [{ ticker: 'YMCXO' }],
  summary: { total_market_value: 10 },
  unpricedCount: 0,
  unpricedTickers: [],
  lastRefresh: '2026-12-02T00:00:00Z',
  currencies: { version: 1 },
}

describe('warren CLI commands', () => {
  it('summary calls GET /api/positions with the Bearer token and prints the summary fields', async () => {
    reply = () => ({ status: 200, body: POSITIONS })
    const r = await run(['summary'])
    expect(r).toEqual({
      code: 0,
      stderr: '',
      stdout: pretty({
        summary: POSITIONS.summary,
        currencies: POSITIONS.currencies,
        unpricedCount: 0,
        unpricedTickers: [],
        lastRefresh: POSITIONS.lastRefresh,
      }),
    })
    expect(seen).toEqual([{ method: 'GET', url: '/api/positions', auth: 'Bearer wpt_test', accept: 'application/json' }])
  })

  it('positions prints positions and onPositions', async () => {
    reply = () => ({ status: 200, body: POSITIONS })
    const r = await run(['positions'])
    expect(r).toEqual({ code: 0, stderr: '', stdout: pretty({ positions: POSITIONS.positions, onPositions: POSITIONS.onPositions }) })
    expect(seen.map(s => s.url)).toEqual(['/api/positions'])
  })

  it('quote joins the tickers into ?tickers= and prints the array', async () => {
    const body = [{ ticker: 'AAPL', price: 1 }, { ticker: 'MSFT', price: 2 }]
    reply = () => ({ status: 200, body })
    const r = await run(['quote', 'AAPL', 'MSFT'])
    expect(r).toEqual({ code: 0, stderr: '', stdout: pretty(body) })
    expect(seen.map(s => s.url)).toEqual(['/api/quote?tickers=AAPL%2CMSFT'])
    expect(seen[0].auth).toBe('Bearer wpt_test')
  })

  it('transactions defaults to the first page of 100', async () => {
    const body = { data: [], pagination: { page: 1, limit: 100, total: 0, totalPages: 0 } }
    reply = () => ({ status: 200, body })
    const r = await run(['transactions'])
    expect(r).toEqual({ code: 0, stderr: '', stdout: pretty(body) })
    expect(seen.map(s => s.url)).toEqual(['/api/transactions?limit=100&offset=0'])
  })

  it('transactions --page --limit maps to limit and offset', async () => {
    await run(['transactions', '--page', '3', '--limit', '20'])
    expect(seen.map(s => s.url)).toEqual(['/api/transactions?limit=20&offset=40'])
  })

  it('transactions --closed calls /api/transactions/closed', async () => {
    const body = { data: [{ ticker: 'AAPL' }], count: 1 }
    reply = () => ({ status: 200, body })
    const r = await run(['transactions', '--closed'])
    expect(r).toEqual({ code: 0, stderr: '', stdout: pretty(body) })
    expect(seen.map(s => s.url)).toEqual(['/api/transactions/closed?limit=100&offset=0'])
  })

  it('alerts calls /api/price-alerts', async () => {
    const body = { alerts: [{ ticker: 'AAPL' }] }
    reply = () => ({ status: 200, body })
    const r = await run(['alerts'])
    expect(r).toEqual({ code: 0, stderr: '', stdout: pretty(body) })
    expect(seen.map(s => s.url)).toEqual(['/api/price-alerts'])
  })
})

describe('warren CLI errors', () => {
  it('missing WARREN_TOKEN is a usage error (exit 2) with no request', async () => {
    const r = await run(['summary'], { WARREN_TOKEN: undefined })
    expect(r).toEqual({ code: 2, stdout: '', stderr: '{"error":"WARREN_TOKEN is not set","status":0}\n' })
    expect(seen).toEqual([])
  })

  it('a 401 prints the API message and status, exit 1', async () => {
    reply = () => ({ status: 401, body: { error: 'Token inválido o revocado.' } })
    const r = await run(['positions'])
    expect(r).toEqual({ code: 1, stdout: '', stderr: '{"error":"Token inválido o revocado.","status":401}\n' })
  })

  it('a non-2xx without a JSON error falls back to the status text', async () => {
    reply = () => ({ status: 503, body: 'nope' })
    const r = await run(['alerts'])
    expect(r).toEqual({ code: 1, stdout: '', stderr: '{"error":"Service Unavailable","status":503}\n' })
  })

  it('a network failure prints status 0, exit 1', async () => {
    // A port that was free a moment ago: nothing listens on it now.
    const closed = createServer()
    await new Promise<void>(resolve => closed.listen(0, '127.0.0.1', resolve))
    const port = (closed.address() as AddressInfo).port
    await new Promise<void>(resolve => closed.close(() => resolve()))
    const r = await run(['alerts'], { WARREN_URL: `http://127.0.0.1:${port}` })
    expect(r.code).toBe(1)
    expect(r.stdout).toBe('')
    const err = JSON.parse(r.stderr)
    expect(err.status).toBe(0)
    expect(err.error).toMatch(/ECONNREFUSED/)
  })

  it('an unknown command is a usage error, exit 2', async () => {
    const r = await run(['buy'])
    expect(r).toEqual({ code: 2, stdout: '', stderr: '{"error":"Unknown command: buy. Run warren --help","status":0}\n' })
    expect(seen).toEqual([])
  })

  it('quote without tickers is a usage error, exit 2', async () => {
    const r = await run(['quote'])
    expect(r).toEqual({ code: 2, stdout: '', stderr: '{"error":"quote needs at least one ticker","status":0}\n' })
    expect(seen).toEqual([])
  })

  it('quote accepts 50 tickers but 51 is a usage error, exit 2, with no request', async () => {
    const tickers = (n: number) => Array.from({ length: n }, (_, i) => `T${i}`)
    expect((await run(['quote', ...tickers(50)])).code).toBe(0)
    expect(seen).toHaveLength(1)

    seen = []
    const r = await run(['quote', ...tickers(51)])
    expect(r).toEqual({ code: 2, stdout: '', stderr: '{"error":"quote takes at most 50 tickers (got 51)","status":0}\n' })
    expect(seen).toEqual([])
  })

  it('an unknown option is a usage error, exit 2', async () => {
    const r = await run(['alerts', '--foo'])
    expect(r.code).toBe(2)
    expect(JSON.parse(r.stderr)).toEqual({ error: expect.stringContaining('--foo'), status: 0 })
  })

  it.each([
    ['--page', '0', '--page must be a positive integer'],
    ['--limit', '1001', '--limit must be an integer from 1 to 1000'],
    ['--limit', 'abc', '--limit must be an integer from 1 to 1000'],
  ])('transactions %s %s is a usage error, exit 2', async (flag, value, error) => {
    const r = await run(['transactions', flag, value])
    expect(r).toEqual({ code: 2, stdout: '', stderr: JSON.stringify({ error, status: 0 }) + '\n' })
    expect(seen).toEqual([])
  })
})

describe('warren CLI help', () => {
  it.each([[[]], [['--help']], [['help']]])('%j prints the overview, exit 0, without a token', async args => {
    const r = await run(args, { WARREN_TOKEN: undefined })
    expect(r.code).toBe(0)
    expect(r.stderr).toBe('')
    for (const s of ['summary', 'positions', 'quote', 'transactions', 'alerts', 'WARREN_TOKEN', 'WARREN_URL', 'Exit codes']) {
      expect(r.stdout).toContain(s)
    }
  })

  it('command help states the units of the amounts it prints', async () => {
    const r = await run(['quote', '--help'], { WARREN_TOKEN: undefined })
    expect(r.code).toBe(0)
    expect(r.stdout).toContain('USD')
    expect(r.stdout).toContain('percent units')
    const p = await run(['summary', '--help'])
    expect(p.stdout).toContain('fraction')
    expect(p.stdout).toContain('ARS')
  })

  it.each([
    [['transactions', '--help'], /quantity, price, commission: USD/],
    [['transactions', '--help'], /ONs: quantity is nominal value \/ 100 and price is USD per 100 nominal/],
    [['transactions', '--help'], /invested, proceeds, pnl: USD/],
    [['transactions', '--help'], /pnl_pct: fraction of invested/],
    [['alerts', '--help'], /USD for US and BCBA: tickers/],
    [['alerts', '--help'], /USDT for crypto/],
    [['alerts', '--help'], /indicator's own units/],
  ])('%j names the currency of its amounts (%s)', async (args, unit) => {
    const r = await run(args, { WARREN_TOKEN: undefined })
    expect(r.code).toBe(0)
    expect(r.stdout).toMatch(unit)
  })
})
