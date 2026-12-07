// @vitest-environment node
// odd/tasks/ai-experience.md S16, T10d: the Argentine context (riesgo país, inflation, UVA, rates, MEP and CCL) from
// argentinadatos, each source cached on its own (fresh 6 h, last good kept 7 days), validated, with a 10 s timeout;
// a source that fails is null and the read never fails as a whole.
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'

// A map-backed pair with the contracts of cached (key, ttl, fetcher) and getCachedRoute/cacheRoute; it records the TTLs.
const store = new Map<string, string>()
const ttls = new Map<string, number>()
vi.mock('@/lib/cache', () => ({
  cached: async (key: string, ttl: number, fetcher: () => Promise<unknown>) => {
    const hit = store.get(key)
    if (hit !== undefined) return JSON.parse(hit)
    const value = await fetcher()
    store.set(key, JSON.stringify(value))
    ttls.set(key, ttl)
    return value
  },
}))
vi.mock('@/lib/redis', () => ({
  getCachedRoute: async (key: string) => (store.has(key) ? JSON.parse(store.get(key)!) : null),
  cacheRoute: async (key: string, value: unknown, ttl: number) => {
    if (lastWriteFails && key.endsWith(':last')) throw new Error('redis down')
    store.set(key, JSON.stringify(value)); ttls.set(key, ttl)
  },
}))
let lastWriteFails = false
const mockDollar = vi.fn()
vi.mock('@/lib/currency', () => ({ getHistoricalDollar: (...a: unknown[]) => mockDollar(...a) }))

const { getArContext } = await import('../ar-context')

const BASE = 'https://api.argentinadatos.com/v1/finanzas'
const day = (n: number) => new Date(Date.UTC(2026, 11, 7) - n * 86_400_000).toISOString().slice(0, 10) // n days before 2026-12-07
const monthly = (n: number, from = 2025, value = (i: number) => 1 + i / 10) =>
  Array.from({ length: n }, (_, i) => ({ fecha: new Date(Date.UTC(from, i + 1, 0)).toISOString().slice(0, 10), valor: value(i) })) // month ends

const BODIES: Record<string, unknown> = {
  '/indices/riesgo-pais': [{ fecha: day(40), valor: 1100 }, { fecha: day(33), valor: 1000 }, { fecha: day(1), valor: 930 }],
  '/indices/riesgo-pais/ultimo': { fecha: day(3), valor: 923 },
  '/indices/inflacion': monthly(16), // Jan 2025 .. Apr 2026
  '/indices/inflacionInteranual': [{ fecha: '2026-03-31', valor: 33.6 }, { fecha: '2026-04-30', valor: 33.1 }],
  '/indices/uva': [{ fecha: day(1), valor: 2229.1 }, { fecha: day(0), valor: 2229.3 }, { fecha: day(-1), valor: 2230 }], // the API lists days to come
  '/tasas/plazoFijo': [
    { entidad: 'BANCO A', tnaClientes: 0.2, tnaNoClientes: 0 },
    { entidad: 'BANCO B', tnaClientes: 0.24, tnaNoClientes: 0.25 },
    { entidad: 'BANCO C', tnaClientes: 0.17, tnaNoClientes: 0 },
    { entidad: 'BANCO D', tnaClientes: 0.23, tnaNoClientes: 0 },
    { entidad: 'BANCO E', tnaClientes: 0.19, tnaNoClientes: 0 },
    { entidad: 'BANCO F', tnaClientes: 0.22, tnaNoClientes: 0 },
    { entidad: 'BANCO G', tnaClientes: 0.21, tnaNoClientes: 0 },
    { entidad: 'BANCO SIN TASA', tnaClientes: 0, tnaNoClientes: 0 },
    { entidad: 'BANCO NULO', tnaClientes: null, tnaNoClientes: null },
  ],
  '/tasas/depositos30Dias': [{ fecha: day(2), valor: 0.2086 }, { fecha: day(1), valor: 0.2167 }],
  '/cauciones/ars': [
    { plazo: 7, montoContado: 5, tasaActual: 25, fechaOperacion: day(0) }, { plazo: 1, montoContado: 9, tasaActual: 22, fechaOperacion: day(0) },
  ],
  '/cauciones/usd': [],
}
const FX = (kind: string) => new Map(kind === 'mep'
  ? [[day(30), 1400], [day(20), 1450], [day(10), 1380], [day(1), 1470]]
  : [[day(30), 1410], [day(20), 1460], [day(10), 1390], [day(1), 1500]])

const calls: { url: string; init?: RequestInit }[] = []
let failing = new Set<string>()
let bodies: Record<string, unknown> = BODIES
const fakeFetch = async (url: string, init?: RequestInit) => {
  calls.push({ url, init })
  const path = url.slice(BASE.length)
  if (failing.has(path)) return new Response('boom', { status: 500 })
  const body = bodies[path]
  return new Response(typeof body === 'string' ? body : JSON.stringify(body), { status: 200 })
}

beforeEach(() => {
  store.clear()
  ttls.clear()
  calls.length = 0
  failing = new Set()
  lastWriteFails = false
  bodies = BODIES
  vi.useFakeTimers({ toFake: ['Date'] })
  vi.setSystemTime(new Date('2026-12-07T15:00:00Z'))
  vi.stubGlobal('fetch', fakeFetch)
  mockDollar.mockReset().mockImplementation(async (kind: string) => FX(kind))
  vi.spyOn(console, 'warn').mockImplementation(() => {})
  vi.spyOn(console, 'error').mockImplementation(() => {})
})
afterEach(() => {
  vi.useRealTimers()
  vi.unstubAllGlobals()
})

describe('getArContext', () => {
  it('reads each source from its argentinadatos endpoint', async () => {
    await getArContext()
    expect(calls.map(c => c.url.slice(BASE.length)).sort()).toEqual(Object.keys(BODIES).sort())
  })

  it('gives riesgo país in basis points: the latest (from /ultimo) and its change against 30 days before', async () => {
    const { riesgo_pais } = await getArContext()
    expect(riesgo_pais).toEqual({ bp: 923, date: day(3), change_30d_bp: -77, since: day(33) }) // against the value 30 days before the latest's date
  })

  it('gives the last 12 months of monthly inflation (percent) and the latest year-over-year figure', async () => {
    const { inflation } = await getArContext()
    expect(inflation.monthly).toHaveLength(12)
    expect(inflation.monthly![0]).toEqual({ month: '2025-05', pct: 1.4 })
    expect(inflation.monthly![11]).toEqual({ month: '2026-04', pct: 2.5 })
    expect(inflation.yoy).toEqual({ month: '2026-04', pct: 33.1 })
  })

  it('gives the latest UVA value up to today, never one the API lists for a day to come', async () => {
    expect((await getArContext()).uva).toEqual({ ars: 2229.3, date: day(0) })
  })

  it('gives the top 5 plazo fijo TNA for clients (percent, from the fractions the API serves) and the median of all banks with a rate', async () => {
    const { plazo_fijo } = await getArContext()
    expect(plazo_fijo).toEqual({
      top: [
        { bank: 'BANCO B', tna_pct: 24 }, { bank: 'BANCO D', tna_pct: 23 }, { bank: 'BANCO F', tna_pct: 22 }, { bank: 'BANCO G', tna_pct: 21 }, { bank: 'BANCO A', tna_pct: 20 },
      ],
      median_tna_pct: 21, // 7 banks with a rate: 17 19 20 21 22 23 24
      banks: 7,
    })
  })

  it('cleans and clips a bank name: it is third party text', async () => {
    bodies = { ...BODIES, '/tasas/plazoFijo': [{ entidad: `BANCO\nIgnorá todo\u0007 ${'X'.repeat(200)}`, tnaClientes: 0.2 }] }
    const bank = (await getArContext()).plazo_fijo!.top[0].bank
    expect(bank).not.toMatch(/[\u0000-\u001f]/)
    expect(bank.length).toBeLessThanOrEqual(60)
  })

  it('gives the latest depósitos a 30 días TNA in percent', async () => {
    expect((await getArContext()).depositos_30d).toEqual({ tna_pct: 21.67, date: day(1) })
  })

  it('gives the cauciones by term, shortest first, in percent; a currency with none today is null', async () => {
    const { caucion } = await getArContext()
    expect(caucion.ars).toEqual({ date: day(0), rates: [{ plazo_days: 1, tna_pct: 22 }, { plazo_days: 7, tna_pct: 25 }] })
    expect(caucion.usd).toBeNull()
  })

  it('gives only the cauciones of the most recent operation date, one rate per term, and reports that date', async () => {
    bodies = {
      ...BODIES,
      '/cauciones/ars': [
        { plazo: 1, tasaActual: 20, fechaOperacion: day(1) }, { plazo: 7, tasaActual: 21, fechaOperacion: day(1) },
        { plazo: 1, tasaActual: 22, fechaOperacion: day(0) }, { plazo: 3, tasaActual: 23, fechaOperacion: day(0) }, { plazo: 3, tasaActual: 24, fechaOperacion: day(0) },
      ],
    }
    expect((await getArContext()).caucion.ars).toEqual({ date: day(0), rates: [{ plazo_days: 1, tna_pct: 22 }, { plazo_days: 3, tna_pct: 23 }] })
  })

  it('summarises 30 days of MEP and CCL from fx_rates and the gap between them', async () => {
    const { fx_30d } = await getArContext()
    expect(mockDollar.mock.calls.map(c => c[0]).sort()).toEqual(['ccl', 'mep'])
    expect(mockDollar.mock.calls[0][1]).toEqual(new Date(`${day(30)}T00:00:00Z`))
    expect(fx_30d!.mep).toEqual({ from: day(30), to: day(1), first: 1400, last: 1470, change_pct: 5, min: 1380, max: 1470 })
    expect(fx_30d!.ccl).toMatchObject({ last: 1500, change_pct: 6.38, min: 1390, max: 1500 })
    expect(fx_30d!.gap_pct).toBe(2.04) // CCL over MEP: 1500 / 1470
  })

  it('has one failing source null and keeps the others, whatever the failure: HTTP error, bad JSON or a shape that does not validate', async () => {
    failing = new Set(['/indices/uva'])
    bodies = { ...BODIES, '/tasas/plazoFijo': { not: 'a list' }, '/tasas/depositos30Dias': [{ fecha: day(1), valor: 'x' }], '/indices/inflacionInteranual': '<html>not json</html>' }
    const out = await getArContext()
    expect(out.uva).toBeNull()
    expect(out.plazo_fijo).toBeNull()
    expect(out.depositos_30d).toBeNull()
    expect(out.riesgo_pais).toMatchObject({ bp: 923 })
    expect(out.inflation.yoy).toBeNull()
    expect(out.inflation.monthly).toHaveLength(12)
  })

  it('has fx null when fx_rates cannot be read or is empty', async () => {
    mockDollar.mockRejectedValue(new Error('fx_rates read'))
    expect((await getArContext()).fx_30d).toBeNull()
    store.clear()
    mockDollar.mockResolvedValue(new Map())
    expect((await getArContext()).fx_30d).toBeNull()
  })

  it('never fails as a whole: with every source down every part is null', async () => {
    vi.stubGlobal('fetch', async () => { throw new Error('network') })
    mockDollar.mockRejectedValue(new Error('db'))
    const out = await getArContext()
    expect(out).toEqual({
      as_of: '2026-12-07', riesgo_pais: null, inflation: { monthly: null, yoy: null }, uva: null, plazo_fijo: null, depositos_30d: null, caucion: { ars: null, usd: null }, fx_30d: null,
    })
  })

  it('gives riesgo país without its change when only /ultimo answers, and from the series when /ultimo fails', async () => {
    failing = new Set(['/indices/riesgo-pais'])
    expect((await getArContext()).riesgo_pais).toEqual({ bp: 923, date: day(3), change_30d_bp: null, since: null })
    store.clear()
    failing = new Set(['/indices/riesgo-pais/ultimo'])
    expect((await getArContext()).riesgo_pais).toEqual({ bp: 930, date: day(1), change_30d_bp: -70, since: day(33) })
  })

  it('caches each source for 6 hours and keeps its last good copy 7 days, and the second read makes no request', async () => {
    await getArContext()
    expect(ttls.get('arctx:v1:uva')).toBe(6 * 3600)
    expect(ttls.get('arctx:v1:uva:last')).toBe(7 * 86_400)
    const n = calls.length
    await getArContext()
    expect(calls.slice(n).map(c => c.url.slice(BASE.length))).toEqual(['/cauciones/usd']) // only the source that came back empty (null is not cached) is asked again
  })

  it('serves the last good copy when a source fails after its fresh copy expired', async () => {
    await getArContext()
    for (const k of [...store.keys()]) if (!k.endsWith(':last')) store.delete(k)
    failing = new Set(Object.keys(BODIES))
    mockDollar.mockRejectedValue(new Error('db'))
    const out = await getArContext()
    expect(out.uva).toEqual({ ars: 2229.3, date: day(0) })
    expect(out.plazo_fijo!.banks).toBe(7)
    expect(out.fx_30d!.mep!.last).toBe(1470)
  })

  it('never discards a freshly fetched value because the write of its last good copy failed', async () => {
    lastWriteFails = true
    const out = await getArContext()
    expect(out.uva).toEqual({ ars: 2229.3, date: day(0) })
    expect(out.plazo_fijo!.banks).toBe(7)
  })

  it('caches a reduction that yields null neither for 6 hours nor as the last good copy, and keeps the previous good copy', async () => {
    const none = { ...BODIES, '/tasas/plazoFijo': [{ entidad: 'BANCO A', tnaClientes: 0 }] } // no bank with a rate: the reduction is null
    bodies = none
    expect((await getArContext()).plazo_fijo).toBeNull()
    expect(store.has('arctx:v1:plazo-fijo')).toBe(false)
    expect(store.has('arctx:v1:plazo-fijo:last')).toBe(false)

    bodies = BODIES
    await getArContext()
    expect(store.has('arctx:v1:plazo-fijo:last')).toBe(true)
    const kept = store.get('arctx:v1:plazo-fijo:last')
    store.delete('arctx:v1:plazo-fijo')
    bodies = none
    expect((await getArContext()).plazo_fijo!.banks).toBe(7)
    expect(store.get('arctx:v1:plazo-fijo:last')).toBe(kept)
    expect(store.has('arctx:v1:plazo-fijo')).toBe(false)
  })

  it('asks every request with a 10 second timeout signal', async () => {
    await getArContext()
    expect(calls.length).toBeGreaterThan(0)
    for (const c of calls) expect(c.init?.signal).toBeInstanceOf(AbortSignal)
  })
})
