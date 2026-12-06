'use client'

import { useId, useRef, useState } from 'react'
import Link from 'next/link'
import { Loader2, Search, Sparkles, X } from 'lucide-react'
import type { HoldingsFilter, PositionInsight } from '@/lib/ai/holdings-filter'
import { describeFilter, needsInsights } from '@/lib/resumen/holdings-filter'

// odd/tasks/ai-experience.md S6, T8c: "buscar en lenguaje natural" above Tenencias. The model only writes a filter
// (POST /api/ai/filter); the dashboard applies it to the rows, so every number shown is still Warren's.
// Nothing is persisted: the filter lives until "Limpiar" or the page closes.

const PLACEHOLDER = 'Buscá en tus posiciones: «CEDEARs tecnológicos», «lo que cayó más de 10% este mes»'
const FAILED = 'No pude armar ese filtro. Probá de otra forma.'
const NO_INSIGHTS = 'No pude leer el sector o la variación de tus posiciones. Probá de nuevo.'

export interface AppliedFilter { filter: HoldingsFilter; insights: PositionInsight[] }
type Status =
  | { kind: 'idle' }
  | { kind: 'sending' }
  | { kind: 'ok' }
  | { kind: 'quiet'; message: string; setup?: boolean }

const FOCUS = 'focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring'

/** The route answers an array; { insights: [...] } is accepted too. A failure is no insights: the filter still runs on the rows. */
async function fetchInsights(): Promise<PositionInsight[] | null> {
  try {
    const res = await fetch('/api/portfolio/insights')
    if (!res.ok) return null
    const body: unknown = await res.json()
    const list = Array.isArray(body) ? body : (body as { insights?: unknown } | null)?.insights
    return Array.isArray(list) ? (list as PositionInsight[]) : null
  } catch {
    return null
  }
}

export default function HoldingsSearch({ onChange, matchCount }: {
  /** The filter to apply to the rows with the insights it needs, or null when there is none. */
  onChange: (applied: AppliedFilter | null) => void
  /** How many rows pass the filter now, for the count and the "no match" line. */
  matchCount?: number
}) {
  const id = useId()
  const [query, setQuery] = useState('')
  const [status, setStatus] = useState<Status>({ kind: 'idle' })
  const [filter, setFilter] = useState<HoldingsFilter | null>(null)
  // Asked on first use only; kept after it answered (a failure is asked again next time).
  const insightsRef = useRef<Promise<PositionInsight[] | null> | null>(null)
  const insights = useRef<PositionInsight[]>([])

  const apply = (f: HoldingsFilter | null) => {
    setFilter(f)
    onChange(f ? { filter: f, insights: insights.current } : null)
  }

  async function submit(e: React.FormEvent) {
    e.preventDefault()
    const q = query.trim()
    if (!q || status.kind === 'sending') return
    setStatus({ kind: 'sending' })
    const pending = insightsRef.current ?? (insightsRef.current = fetchInsights())
    try {
      const [res, found] = await Promise.all([
        fetch('/api/ai/filter', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ query: q }) }),
        pending,
      ])
      if (!found) insightsRef.current = null
      insights.current = found ?? []
      const body: Record<string, unknown> | null = await res.json().catch(() => null)
      if (!res.ok) {
        apply(null)
        setStatus({ kind: 'quiet', message: typeof body?.error === 'string' ? body.error : FAILED, setup: res.status === 409 })
      } else if (body?.status === 'ok' && body.filter && typeof body.filter === 'object') {
        const f = body.filter as HoldingsFilter
        // Without the insights, a filter on sector or on another period's change would match nothing: do not apply it.
        if (!found && needsInsights(f)) {
          apply(null)
          setStatus({ kind: 'quiet', message: NO_INSIGHTS })
        } else {
          apply(f)
          setStatus({ kind: 'ok' })
        }
      } else {
        apply(null)
        setStatus({ kind: 'quiet', message: (body?.status === 'refused' || body?.status === 'error') && typeof body.message === 'string' ? body.message : FAILED })
      }
    } catch {
      apply(null)
      setStatus({ kind: 'quiet', message: FAILED })
    }
  }

  function clear() {
    apply(null)
    setStatus({ kind: 'idle' })
  }

  function remove(next: HoldingsFilter) {
    if (describeFilter(next).length === 0) clear()
    else apply(next)
  }

  const sending = status.kind === 'sending'
  const criteria = filter ? describeFilter(filter) : []

  return (
    <form role="search" aria-label="Buscar en tus posiciones" onSubmit={submit} className="grid grid-cols-[minmax(0,1fr)] gap-2 pt-3">
      <label htmlFor={id} className="sr-only">Buscar en tus posiciones</label>
      <div className="flex min-w-0 gap-2">
        <div className="relative min-w-0 flex-1">
          <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-ink-3" strokeWidth={1.5} aria-hidden="true" />
          <input
            id={id}
            type="text"
            value={query}
            onChange={e => setQuery(e.target.value)}
            maxLength={300}
            enterKeyHint="search"
            autoComplete="off"
            placeholder={PLACEHOLDER}
            className={`h-9 w-full min-w-0 truncate rounded-md border border-line-strong bg-surface pl-9 pr-3 text-base text-ink placeholder:text-ink-3 min-[820px]:text-sm max-[819px]:h-11 ${FOCUS}`}
          />
        </div>
        <button
          type="submit"
          disabled={sending || !query.trim()}
          className={`inline-flex h-9 flex-none items-center justify-center gap-1.5 rounded-md border border-line-strong bg-surface px-3 text-[13px] font-medium text-ink hover:bg-hover disabled:opacity-50 max-[819px]:h-11 ${FOCUS}`}
        >
          {sending ? <><Loader2 className="h-3.5 w-3.5 animate-spin" strokeWidth={1.5} aria-hidden="true" />Buscando</> : 'Buscar'}
        </button>
      </div>

      {/* The placeholder is cut off at phone width, so the examples show below the box until the first search. */}
      {status.kind === 'idle' && !filter && (
        <p className="text-[13px] text-ink-3 min-[820px]:hidden">Probá «CEDEARs tecnológicos» o «lo que cayó más de 10% este mes».</p>
      )}

      {/* The region that changes with each state: announced politely, never interrupting. */}
      <div aria-live="polite" aria-busy={sending} className="min-w-0 empty:hidden">
        {sending && (
          <p className="flex items-center gap-2 text-[13px] text-ink-2">
            <Loader2 className="h-4 w-4 flex-none animate-spin text-accent-ink" strokeWidth={1.5} aria-hidden="true" />
            Buscando en tus posiciones…
          </p>
        )}
        {status.kind === 'quiet' && (
          <p className="text-[13px] text-ink-2">
            {status.message}
            {status.setup && (
              <> <Link href="/asistente" className={`inline-flex min-h-6 items-center font-medium text-accent-ink underline-offset-2 hover:underline max-[819px]:min-h-11 ${FOCUS}`}>Ir al asistente</Link></>
            )}
          </p>
        )}
        {filter && (
          <div className="grid min-w-0 gap-2">
            <ul className="flex min-w-0 flex-wrap items-center gap-1.5" aria-label="Filtro aplicado">
              {filter.label && (
                <li className="inline-flex min-h-8 min-w-0 items-center gap-1.5 rounded-md bg-accent-soft px-2.5 text-[13px] font-medium text-accent-ink max-[819px]:min-h-11">
                  <Sparkles className="h-3.5 w-3.5 flex-none" strokeWidth={1.5} aria-hidden="true" />
                  <span className="min-w-0 break-words">{filter.label}</span>
                </li>
              )}
              {criteria.map(c => (
                <li key={c.id} className="inline-flex min-h-8 min-w-0 items-center rounded-md border border-line-strong bg-surface pl-2.5 text-[13px] text-ink max-[819px]:min-h-11">
                  <span className="min-w-0 break-words">{c.text}</span>
                  <button
                    type="button"
                    onClick={() => remove(c.remove(filter))}
                    aria-label={`Quitar filtro: ${c.text}`}
                    className={`inline-flex h-8 w-8 flex-none items-center justify-center rounded-md text-ink-3 hover:text-ink max-[819px]:h-11 max-[819px]:w-11 ${FOCUS}`}
                  >
                    <X className="h-3.5 w-3.5" strokeWidth={1.5} aria-hidden="true" />
                  </button>
                </li>
              ))}
              <li>
                <button type="button" onClick={clear} className={`inline-flex min-h-8 items-center px-1 text-[13px] font-medium text-accent-ink hover:underline hover:underline-offset-2 max-[819px]:min-h-11 ${FOCUS}`}>Limpiar</button>
              </li>
            </ul>
            {matchCount === 0
              ? <p className="text-sm text-ink-2">Ninguna posición cumple ese filtro.</p>
              : matchCount !== undefined && <p className="text-[13px] tabular-nums text-ink-3">{matchCount} {matchCount === 1 ? 'posición' : 'posiciones'}</p>}
          </div>
        )}
      </div>
    </form>
  )
}
