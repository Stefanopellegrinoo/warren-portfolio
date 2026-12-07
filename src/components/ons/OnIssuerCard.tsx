'use client'

import { useEffect, useId, useState } from 'react'
import Link from 'next/link'
import { assetHref } from '@/components/shell/nav'
import { shortName } from '@/lib/fundamentals/explain'
import type { AssetPage } from '@/lib/fundamentals/service'
import { healthAnswer, type Tone } from '@/lib/fundamentals/summary'
import { issuerTicker } from '@/lib/on-issuers'
import { cn } from '@/lib/utils'
import { tag, type TagTone } from './ui'

// odd/tasks/ai-experience.md S13, T9d: the "Emisor" card of the ON page. When the issuer is one of the mapped listed companies it
// reads that company's asset page and shows "¿Está sana?" (healthAnswer, no AI), in the look of the Resumen's answer cards,
// with a link to its ficha. Not mapped: it says so and asks nothing.

// `for` is the ticker a result belongs to: after the ON changes, the previous company never shows under the new one.
type State =
  | { kind: 'loading' }
  | { kind: 'ready'; page: AssetPage }
  | { kind: 'error' }
type Result = { for: string; state: Exclude<State, { kind: 'loading' }> }

// Same tokens as the Resumen cards (CARD in ResumenTab); the buttons and links are 44 px under 820 px.
const CARD = 'min-w-0 rounded-lg border border-line bg-surface p-4'
const FOCUS = 'focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring'
const BUTTON = `inline-flex min-h-9 flex-none items-center rounded-md border border-line-strong bg-surface px-3 text-[15px] font-medium text-ink hover:bg-hover ${FOCUS} max-[819px]:min-h-11`
const LINK = `inline-flex min-h-9 max-w-full items-center font-medium text-accent-ink underline-offset-2 hover:underline ${FOCUS} max-[819px]:min-h-11`
const TONE: Record<Tone, TagTone> = { ok: 'ok', neutral: 'neutral', warn: 'warn', bad: 'danger' }
/** "46 %" never breaks before its sign. */
const keepPct = (s: string) => s.replace(/ %/g, ' %')

const isPage = (v: unknown): v is AssetPage => {
  const p = v as Record<string, unknown> | null
  return !!p && typeof p.ticker === 'string' && typeof p.name === 'string' && 'metrics' in p
}

export default function OnIssuerCard({ issuer, className }: { issuer: string | null; className?: string }) {
  const id = useId()
  const ticker = issuerTicker(issuer)
  const [result, setResult] = useState<Result | null>(null)
  const [attempt, setAttempt] = useState(0)
  const state: State = result !== null && result.for === ticker ? result.state : { kind: 'loading' }

  useEffect(() => {
    if (ticker === null) return
    let current = true
    fetch(`/api/asset/${encodeURIComponent(ticker)}`)
      .then(async (res): Promise<Result['state']> => {
        const body: unknown = res.ok ? await res.json().catch(() => null) : null
        return isPage(body) ? { kind: 'ready', page: body } : { kind: 'error' }
      })
      .catch((): Result['state'] => ({ kind: 'error' }))
      .then((next) => { if (current) setResult({ for: ticker, state: next }) })
    return () => { current = false }
  }, [ticker, attempt])

  const answer = ticker !== null && state.kind === 'ready' && state.page.metrics ? healthAnswer(state.page) : null
  const company = ticker !== null && state.kind === 'ready' ? shortName(state.page.name) : null

  return (
    <section aria-labelledby={id} className={cn(CARD, className)}>
      <h3 id={id} className="text-[17px] font-semibold leading-tight">Emisor</h3>
      <div aria-busy={ticker !== null && state.kind === 'loading'} className="min-w-0">
        {ticker === null && <p className="mt-3 text-[15px] text-ink-2">No tenemos los balances de este emisor.</p>}
        {ticker !== null && state.kind === 'loading' && (
          <div className="mt-3 grid gap-2" aria-hidden="true">
            {['w-1/3', 'w-11/12', 'w-2/3'].map((w) => <span key={w} className={`block h-4 rounded bg-surface-2 motion-safe:animate-pulse ${w}`} />)}
          </div>
        )}
        {ticker !== null && state.kind === 'error' && (
          <div className="mt-3 flex flex-wrap items-center gap-x-4 gap-y-2">
            <p className="min-w-0 text-[15px] text-ink-2">No pudimos cargar los balances del emisor.</p>
            <button type="button" onClick={() => { setResult(null); setAttempt((n) => n + 1) }} className={BUTTON}>Reintentar</button>
          </div>
        )}
        {ticker !== null && state.kind === 'ready' && (
          <>
            <p className="mt-1 break-words text-[15px] text-ink-2">{company} · ¿Está sana?</p>
            {answer ? (
              <>
                {answer.tone && (
                  <p className="mt-3">
                    <span data-tone={answer.tone} className={cn(tag(TONE[answer.tone]), 'min-h-7 px-2.5 text-[15px]')}>{answer.label}</span>
                  </p>
                )}
                <p className="mt-2 max-w-prose text-[17px] leading-snug">{keepPct(answer.text)}</p>
              </>
            ) : (
              <p className="mt-3 text-[15px] text-ink-2">Esta empresa todavía no tiene balances cargados.</p>
            )}
            <p className="mt-3 border-t border-line pt-3">
              <Link href={assetHref(ticker)} className={LINK}>Ver la ficha de {company}</Link>
            </p>
          </>
        )}
      </div>
    </section>
  )
}
