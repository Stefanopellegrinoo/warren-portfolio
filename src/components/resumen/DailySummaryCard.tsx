'use client'

import { useCallback, useEffect, useRef, useState } from 'react'
import Link from 'next/link'
import { Sparkles } from 'lucide-react'
import RichText from '@/components/assistant/RichText'
import { askAssistant } from '@/components/assistant/open-state'

// odd/tasks/ai-experience.md S4, T7: the assistant's summary of today on Resumen. One request per page load (and per
// "Reintentar"): the server keeps the day's summary, so reopening the page costs no model call.

interface Summary { day: string; text: string; provider: string; model: string; createdAt: string }
type State =
  | { kind: 'loading' }
  | { kind: 'ready'; summary: Summary }
  | { kind: 'error'; message: string }
  | { kind: 'not_set_up' }
  | { kind: 'hidden' }

const FAILED = 'No pudimos armar el resumen de hoy.'
const QUESTION = 'Contame más del resumen de hoy de mi cartera.'
const BUTTON = 'inline-flex min-h-8 flex-none items-center rounded-md border border-line-strong bg-surface px-3 text-[13px] font-medium text-ink hover:bg-hover focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring max-[819px]:min-h-11'

const isSummary = (v: unknown): v is Summary => {
  const s = v as Record<string, unknown> | null
  return !!s && typeof s.day === 'string' && typeof s.text === 'string' && typeof s.model === 'string'
}

async function fetchSummary(): Promise<State> {
  try {
    const res = await fetch('/api/ai/summary')
    // Not set up on the server, or no session: nothing useful to say here.
    if (res.status === 503 || res.status === 401) return { kind: 'hidden' }
    const body: Record<string, unknown> | null = await res.json().catch(() => null)
    if (!res.ok) return { kind: 'error', message: res.status === 429 && typeof body?.error === 'string' ? body.error : FAILED } // the wait message is the user's to read
    if (body?.status === 'ready' && isSummary(body.summary)) return { kind: 'ready', summary: body.summary }
    if (body?.status === 'not_set_up') return { kind: 'not_set_up' }
    if (body?.status === 'empty') return { kind: 'hidden' }
    return { kind: 'error', message: body?.status === 'error' && typeof body.message === 'string' ? body.message : FAILED }
  } catch {
    return { kind: 'error', message: FAILED }
  }
}

/** "lunes, 7 de diciembre", from the Argentina day the server stored (no time zone shift: the day is already the right one). */
const dayLabel = (day: string) =>
  new Date(`${day}T12:00:00Z`).toLocaleDateString('es-AR', { weekday: 'long', day: 'numeric', month: 'long', timeZone: 'UTC' })

/** Keeps a figure whole on a narrow screen: "US$ +72,90" and "+2,1 %" never split across two lines. */
const keepFigures = (text: string) => text.replace(/(US\$|USD|ARS|\$) (?=[+\-−]?\d)/g, '$1\u00a0').replace(/(\d) %/g, '$1\u00a0%')

function Skeleton() {
  return (
    <div className="mt-3 grid gap-2" aria-hidden="true">
      {['w-11/12', 'w-4/5', 'w-2/3'].map(w => <span key={w} className={`block h-4 rounded bg-surface-2 motion-safe:animate-pulse ${w}`} />)}
    </div>
  )
}

export default function DailySummaryCard() {
  const [state, setState] = useState<State>({ kind: 'loading' })
  const started = useRef(false)

  const load = useCallback(() => {
    setState({ kind: 'loading' })
    fetchSummary().then(setState)
  }, [])
  // Once per page load: the guard keeps React's development double effect from asking twice.
  useEffect(() => {
    if (started.current) return
    started.current = true
    load()
  }, [load])

  if (state.kind === 'hidden') return null
  if (state.kind === 'not_set_up') {
    return (
      <section aria-label="Resumen del día" className="flex min-w-0 items-center gap-2 rounded-lg border border-line bg-surface px-4 py-3 text-sm">
        <Sparkles className="h-4 w-4 flex-none text-accent-ink" strokeWidth={1.5} aria-hidden="true" />
        <Link href="/asistente" className="inline-flex min-h-6 items-center font-medium text-accent-ink underline-offset-2 hover:underline focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring max-[819px]:min-h-11">
          Configurá el asistente para ver un resumen de tu cartera cada día.
        </Link>
      </section>
    )
  }

  return (
    <section aria-labelledby="h-resumen-dia" className="min-w-0 rounded-lg border border-line bg-surface p-5 lg:p-6">
      <div className="flex flex-wrap items-baseline justify-between gap-x-3 gap-y-1">
        <h2 id="h-resumen-dia" className="flex items-center gap-1.5 text-base font-semibold tracking-[-0.005em]">
          <Sparkles className="h-4 w-4 text-accent-ink" strokeWidth={1.5} aria-hidden="true" />
          Resumen del día
        </h2>
        {state.kind === 'ready' && <span className="text-[13px] text-ink-3 first-letter:uppercase">{dayLabel(state.summary.day)}</span>}
      </div>

      {/* The region that changes from "armando" to the summary: announced politely, never interrupting. */}
      <div aria-live="polite" aria-busy={state.kind === 'loading'} className="min-w-0">
        {state.kind === 'loading' && (
          <div className="min-h-[104px]">
            <p className="mt-3 text-sm text-ink-2">Armando el resumen de hoy…</p>
            <Skeleton />
          </div>
        )}
        {state.kind === 'error' && (
          <div className="mt-3 flex flex-wrap items-center justify-between gap-x-4 gap-y-2">
            <p className="min-w-0 text-sm text-ink-2">{state.message}</p>
            <button type="button" onClick={load} className={BUTTON}>Reintentar</button>
          </div>
        )}
        {state.kind === 'ready' && (
          <>
            <div className="mt-3 min-w-0 text-sm leading-relaxed"><RichText text={keepFigures(state.summary.text)} /></div>
            <div className="mt-4 flex flex-wrap items-center justify-between gap-x-4 gap-y-2 border-t border-line pt-3">
              <p className="min-w-0 text-[13px] text-ink-3">Lo armó tu asistente con {state.summary.model} · se renueva mañana</p>
              <button type="button" onClick={e => askAssistant(QUESTION, e.currentTarget)} className={BUTTON}>Preguntar más</button>
            </div>
          </>
        )}
      </div>
    </section>
  )
}
