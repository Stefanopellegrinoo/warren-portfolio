'use client'

import { useCallback, useEffect, useId, useRef, useState } from 'react'
import Link from 'next/link'
import { Sparkles } from 'lucide-react'
import RichText from '@/components/assistant/RichText'
import { AdviceNote } from '@/components/assistant/AssistantParts'
import { askAssistant } from '@/components/assistant/open-state'
import { ADVICE_NOTICE } from '@/lib/ai/guard'
import { cn } from '@/lib/utils'

// odd/tasks/ai-experience.md S11, T9b: "Analizar con IA" at the end of Resumen. S13, T9d: the ON page reuses it with its own words (`copy`). One GET on load (it never generates); the
// model is only called by the click, with POST, and the server keeps the text until the next balance comes out.

interface Analysis { ticker: string; asOf: string; text: string; provider: string; model: string; createdAt: string }
type State =
  | { kind: 'loading' }
  | { kind: 'none'; previous?: Analysis }
  | { kind: 'generating'; previous?: Analysis }
  | { kind: 'ready'; analysis: Analysis }
  | { kind: 'error'; message: string; retry: 'read' | 'generate'; previous?: Analysis }
  | { kind: 'not_set_up' }
  | { kind: 'hidden' }

/** The words that change between a company's balance and an ON's data; the rest of the card is the same. */
export interface AnalysisCopy {
  /** Before the date of the data the analysis is based on. */
  basedOn: string
  analyzing: string
  /** Shown with the button when a newer balance (or ON data) came out after the stored analysis. */
  newData: string
  notSetUp: string
  /** What "Preguntar más" asks the assistant; by default about the ticker. */
  question?: string
}
const COMPANY_COPY: AnalysisCopy = {
  basedOn: 'Basado en el balance al', analyzing: 'Analizando el balance…', newData: 'Hay un balance nuevo',
  notSetUp: 'Configurá el asistente para analizar esta empresa con IA.',
}

const URL = '/api/ai/asset-analysis'
// The text of ANALYSIS_ERROR (lib/ai/asset-analysis.ts, a server module this client file cannot import); the card's test pins them equal.
const FAILED = 'No pudimos armar el análisis. Probá de nuevo en un rato.'
const READ_FAILED = 'No pudimos revisar si ya hay un análisis.'
const FOCUS = 'focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring'
// Same tokens as the other Resumen cards (CARD in ResumenTab); the buttons are 44 px under 820 px.
const BUTTON = `inline-flex min-h-9 flex-none items-center rounded-md border border-line-strong bg-surface px-3 text-[15px] font-medium text-ink hover:bg-hover ${FOCUS} max-[819px]:min-h-11`
const longDate = new Intl.DateTimeFormat('es-AR', { day: 'numeric', month: 'long', year: 'numeric', timeZone: 'UTC' })

const isAnalysis = (v: unknown): v is Analysis => {
  const a = v as Record<string, unknown> | null
  return !!a && typeof a.asOf === 'string' && typeof a.text === 'string' && typeof a.model === 'string'
}

/** What an answer of GET or POST means for the card; `from` says what a retry would repeat. */
async function parse(res: Response, from: 'read' | 'generate', previous?: Analysis): Promise<State> {
  // No session, or no assistant on the server: nothing useful to say here. No settings: the card points to them.
  if (res.status === 401 || res.status === 503) return { kind: 'hidden' }
  if (res.status === 409) return { kind: 'not_set_up' }
  const body: Record<string, unknown> | null = await res.json().catch(() => null)
  // The wait message of a 429 is the user's to read.
  if (!res.ok) return { kind: 'error', message: res.status === 429 && typeof body?.error === 'string' ? body.error : from === 'read' ? READ_FAILED : FAILED, retry: from, previous }
  if (body?.status === 'ready' && isAnalysis(body.analysis)) return { kind: 'ready', analysis: body.analysis }
  if (body?.status === 'not_set_up') return { kind: 'not_set_up' }
  if (body?.status === 'unavailable') return { kind: 'hidden' }
  if (body?.status === 'none') return { kind: 'none', previous: body.stale === true && isAnalysis(body.previous) ? body.previous : undefined }
  return { kind: 'error', message: body?.status === 'error' && typeof body.message === 'string' ? body.message : from === 'read' ? READ_FAILED : FAILED, retry: from, previous }
}

/** The stored text ends with the fixed advice notice: the prose is one thing, the notice a quiet note apart. */
function Text({ text }: { text: string }) {
  const advice = text.endsWith(ADVICE_NOTICE)
  const prose = advice ? text.slice(0, -ADVICE_NOTICE.length).trimEnd() : text
  return (
    <>
      <div className="mt-3 min-w-0 text-[15px] leading-snug"><RichText text={prose} /></div>
      {advice && <div className="mt-3"><AdviceNote>{ADVICE_NOTICE}</AdviceNote></div>}
    </>
  )
}

function Footer({ analysis, basedOn, question }: { analysis: Analysis; basedOn: string; question: string }) {
  return (
    <div className="mt-3 flex flex-wrap items-center justify-between gap-x-4 gap-y-2 border-t border-line pt-3">
      <p className="min-w-0 text-[15px] text-ink-2">{basedOn} {longDate.format(new Date(`${analysis.asOf}T00:00:00Z`))}</p>
      <button type="button" onClick={e => askAssistant(question, e.currentTarget)} className={BUTTON}>Preguntar más</button>
    </div>
  )
}

export function AnalysisCard({ ticker, className, copy }: { ticker: string; className?: string; copy?: Partial<AnalysisCopy> }) {
  const id = useId()
  const words = { ...COMPANY_COPY, ...copy }
  const [state, setState] = useState<State>({ kind: 'loading' })
  const started = useRef(false)

  const read = useCallback(() => {
    setState({ kind: 'loading' })
    fetch(`${URL}?ticker=${encodeURIComponent(ticker)}`)
      .then(res => parse(res, 'read'))
      .catch((): State => ({ kind: 'error', message: READ_FAILED, retry: 'read' }))
      .then(setState)
  }, [ticker])
  const generate = useCallback((previous?: Analysis) => {
    setState({ kind: 'generating', previous })
    fetch(URL, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ ticker }) })
      .then(res => parse(res, 'generate', previous))
      .catch((): State => ({ kind: 'error', message: FAILED, retry: 'generate', previous }))
      .then(setState)
  }, [ticker])
  // Once per page load: the guard keeps React's development double effect from asking twice.
  useEffect(() => {
    if (started.current) return
    started.current = true
    read()
  }, [read])

  if (state.kind === 'hidden') return null
  const previous = 'previous' in state ? state.previous : undefined
  const shown = state.kind === 'ready' ? state.analysis : previous

  return (
    <section aria-labelledby={id} className={cn('min-w-0 rounded-lg border border-line bg-surface p-4', className)}>
      <h3 id={id} className="flex items-center gap-1.5 text-[17px] font-semibold leading-tight">
        <Sparkles className="h-4 w-4 flex-none text-accent-ink" strokeWidth={1.5} aria-hidden="true" />
        Análisis con IA
      </h3>

      {/* The region that changes between the states: announced politely, never interrupting. */}
      <div aria-live="polite" aria-busy={state.kind === 'loading' || state.kind === 'generating'} className="min-w-0">
        {state.kind === 'loading' && (
          <div className="mt-3 grid gap-2" aria-hidden="true">
            {['w-11/12', 'w-2/3'].map(w => <span key={w} className={`block h-4 rounded bg-surface-2 motion-safe:animate-pulse ${w}`} />)}
          </div>
        )}
        {state.kind === 'not_set_up' && (
          <p className="mt-3 text-[15px]">
            <Link href="/asistente" className={`inline-flex min-h-6 items-center font-medium text-accent-ink underline-offset-2 hover:underline ${FOCUS} max-[819px]:min-h-11`}>
              {words.notSetUp}
            </Link>
          </p>
        )}
        {state.kind === 'generating' && <p className="mt-3 text-[15px] text-ink-2 motion-safe:animate-pulse">{words.analyzing}</p>}
        {state.kind === 'error' && (
          <div className="mt-3 flex flex-wrap items-center gap-x-4 gap-y-2">
            <p className="min-w-0 text-[15px] text-ink-2">{state.message}</p>
            <button type="button" onClick={() => (state.retry === 'read' ? read() : generate(previous))} className={BUTTON}>Reintentar</button>
          </div>
        )}
        {state.kind === 'none' && (
          <div className="mt-3 flex flex-wrap items-center gap-x-4 gap-y-2">
            <p className="min-w-0 text-[15px] text-ink-2">{previous ? words.newData : 'Usa tu asistente y tu cuota'}</p>
            <button type="button" onClick={() => generate(previous)} className={BUTTON}>Analizar con IA</button>
          </div>
        )}
        {shown && state.kind !== 'generating' && <><Text text={shown.text} /><Footer analysis={shown} basedOn={words.basedOn} question={words.question ?? `Contame más del análisis de ${ticker}.`} /></>}
        {/* A new analysis in the making keeps the previous text in view, quietly. */}
        {shown && state.kind === 'generating' && <><Text text={shown.text} /></>}
      </div>
    </section>
  )
}
