import { z } from 'zod'
import { cached } from '@/lib/cache'
import { getHistoricalDollar } from '@/lib/currency'
import { cacheRoute, getCachedRoute } from '@/lib/redis'
import { argentinaDate } from '@/lib/utils'
import { cleanText } from '@/lib/ai/clean-text'
import type { FxKind } from '@/lib/fx-rates'

// The Argentine context behind the assistant's get_ar_context (odd/tasks/ai-experience.md S16, T10d): riesgo país,
// inflation, UVA, the plazo fijo, depósito and caución rates from argentinadatos, and 30 days of MEP and CCL from fx_rates.
// Each source is read, validated and reduced on its own and cached on its own: fresh 6 hours, its last good copy kept
// 7 days. A source that fails (HTTP, timeout, a shape that does not validate) serves that copy or is null; nothing here throws.
// ponytail: live fetch plus cache, no table. An ingest job into its own table if this gets heavy (the riesgo país
// series is ~400 KB, read at most every 6 hours).

const BASE = 'https://api.argentinadatos.com/v1/finanzas'
const TIMEOUT_MS = 10_000
const FRESH_SEC = 6 * 3600
const KEPT_SEC = 7 * 86_400
const DAY_MS = 86_400_000
const MONTHS = 12
const CHANGE_DAYS = 30
const TOP_BANKS = 5
const CAUCION_TERMS = 5
const BANK_CHARS = 60

const day = z.string().regex(/^\d{4}-\d{2}-\d{2}/).transform(s => s.slice(0, 10))
const point = z.object({ fecha: day, valor: z.number() })
const series = z.array(point)
const plazoFijo = z.array(z.object({ entidad: z.string(), tnaClientes: z.number().nullable() }))
const caucion = z.array(z.object({ plazo: z.number(), tasaActual: z.number(), fechaOperacion: day.nullable().optional() }))
type Point = z.infer<typeof point>

const r2 = (x: number) => Math.round(x * 100) / 100 + 0 // + 0: no negative zero
const shift = (d: string, days: number) => new Date(Date.parse(d) + days * DAY_MS).toISOString().slice(0, 10)
/** The newest point on or before `upTo`. */
const latest = (rows: Point[], upTo = '9999-12-31') =>
  rows.filter(r => r.fecha <= upTo).reduce<Point | null>((best, r) => (best === null || r.fecha > best.fecha ? r : best), null)
/** argentinadatos' TNA of plazo fijo and depósitos are fractions (0.19), though its OpenAPI says percent: a value up to 2 is read as a fraction. */
const tnaPct = (v: number) => r2(v <= 2 ? v * 100 : v)

/** One source: `cached` for the fresh copy, `<key>:last` for the last good one. A failure, or a reduction that yields null
 *  (nothing to cache or keep), serves the last good copy, else null. A failing write of the last copy never loses the fresh value. */
async function source<T>(name: string, load: () => Promise<T>): Promise<T | null> {
  const key = `arctx:v1:${name}`
  try {
    return await cached(key, FRESH_SEC, async () => {
      const value = await load()
      if (value === null) throw new Error('nothing to serve')
      await cacheRoute(`${key}:last`, value, KEPT_SEC).catch(err => console.warn(`[ar-context] ${name} last copy:`, err instanceof Error ? err.message : err))
      return value
    })
  } catch (err) {
    console.warn(`[ar-context] ${name}:`, err instanceof Error ? err.message : err)
    return getCachedRoute<T>(`${key}:last`)
  }
}

/** One argentinadatos endpoint, validated; the reduction keeps only what the tool returns. */
const fromApi = <S extends z.ZodType, T>(name: string, path: string, schema: S, reduce: (raw: z.infer<S>, today: string) => T) =>
  source(name, async () => {
    const res = await fetch(`${BASE}${path}`, { signal: AbortSignal.timeout(TIMEOUT_MS) })
    if (!res.ok) throw new Error(`HTTP ${res.status}`)
    return reduce(schema.parse(await res.json()), argentinaDate())
  })

/** The rows of the most recent operation date only (all of them when none is dated), one per term (the first listed). */
const curve = (all: z.infer<typeof caucion>) => {
  const date = all.reduce<string | null>((best, r) => (r.fechaOperacion && (best === null || r.fechaOperacion > best) ? r.fechaOperacion : best), null)
  const rows = all.filter(r => (r.fechaOperacion ?? null) === date).filter((r, i, rs) => rs.findIndex(o => o.plazo === r.plazo) === i)
  const rates = rows.sort((a, b) => a.plazo - b.plazo).slice(0, CAUCION_TERMS).map(r => ({ plazo_days: r.plazo, tna_pct: r2(r.tasaActual) })) // tasaActual is already a percent
  return rates.length ? { date, rates } : null
}

/** MEP or CCL over the 30 days before today, from fx_rates (closed days: today's rate is still moving). */
const fx = (kind: FxKind) =>
  source(`fx-${kind}`, async () => {
    const from = shift(argentinaDate(), -CHANGE_DAYS)
    const rates = [...(await getHistoricalDollar(kind, new Date(`${from}T00:00:00Z`))).entries()].sort(([a], [b]) => a.localeCompare(b))
    if (rates.length === 0) throw new Error('no rates')
    const values = rates.map(([, v]) => v)
    const [first, last] = [rates[0], rates[rates.length - 1]]
    return { from: first[0], to: last[0], first: r2(first[1]), last: r2(last[1]), change_pct: r2((last[1] / first[1] - 1) * 100), min: r2(Math.min(...values)), max: r2(Math.max(...values)) }
  })

export async function getArContext() {
  const [rp, rpLast, monthly, yoy, uva, pf, deposits, cauArs, cauUsd, mep, ccl] = await Promise.all([
    // The series is ~8,000 days: only the newest, and the days a 30-day change can start from, are kept.
    fromApi('riesgo-pais', '/indices/riesgo-pais', series, rows => {
      const last = latest(rows)
      return last && { last, recent: rows.filter(r => r.fecha >= shift(last.fecha, -2 * CHANGE_DAYS)) }
    }),
    fromApi('riesgo-pais-ultimo', '/indices/riesgo-pais/ultimo', point, p => p),
    fromApi('inflacion', '/indices/inflacion', series, rows =>
      [...rows].sort((a, b) => a.fecha.localeCompare(b.fecha)).slice(-MONTHS).map(r => ({ month: r.fecha.slice(0, 7), pct: r2(r.valor) }))),
    fromApi('inflacion-interanual', '/indices/inflacionInteranual', series, rows => {
      const l = latest(rows)
      return l && { month: l.fecha.slice(0, 7), pct: r2(l.valor) }
    }),
    // The API lists the UVA of the days to come: the one of today, or the last before.
    fromApi('uva', '/indices/uva', series, (rows, today) => {
      const l = latest(rows, today)
      return l && { ars: l.valor, date: l.fecha }
    }),
    fromApi('plazo-fijo', '/tasas/plazoFijo', plazoFijo, rows => {
      const banks = rows.filter(b => b.tnaClientes !== null && b.tnaClientes > 0).map(b => ({ bank: cleanText(b.entidad, BANK_CHARS), tna_pct: tnaPct(b.tnaClientes!) }))
      if (banks.length === 0) return null
      const rates = banks.map(b => b.tna_pct).sort((a, b) => a - b)
      const mid = rates.length >> 1
      const median = rates.length % 2 ? rates[mid] : (rates[mid - 1] + rates[mid]) / 2
      return { top: [...banks].sort((a, b) => b.tna_pct - a.tna_pct).slice(0, TOP_BANKS), median_tna_pct: r2(median), banks: banks.length }
    }),
    fromApi('depositos-30', '/tasas/depositos30Dias', series, rows => {
      const l = latest(rows)
      return l && { tna_pct: tnaPct(l.valor), date: l.fecha }
    }),
    fromApi('caucion-ars', '/cauciones/ars', caucion, curve),
    fromApi('caucion-usd', '/cauciones/usd', caucion, curve),
    fx('mep'),
    fx('ccl'),
  ])

  // /ultimo is the latest; the series stands in when it fails. The change is against the day 30 before the latest's date.
  const now = rpLast ?? rp?.last ?? null
  const before = now && rp ? latest(rp.recent, shift(now.fecha, -CHANGE_DAYS)) : null
  return {
    as_of: argentinaDate(),
    riesgo_pais: now && { bp: now.valor, date: now.fecha, change_30d_bp: before ? r2(now.valor - before.valor) : null, since: before?.fecha ?? null },
    inflation: { monthly, yoy },
    uva,
    plazo_fijo: pf,
    depositos_30d: deposits,
    caucion: { ars: cauArs, usd: cauUsd },
    fx_30d: mep || ccl ? { mep, ccl, gap_pct: mep && ccl ? r2((ccl.last / mep.last - 1) * 100) : null } : null,
  }
}
