'use client'

import { useId, useState } from 'react'
import { AlertTriangle, Check, ChevronRight, Info, Loader2, RefreshCw, Sparkles, Undo2 } from 'lucide-react'
import { cn, formatAge, formatNumber, formatPct, isPriceStale } from '@/lib/utils'
import type { DataBlock, QuoteItem } from '@/lib/ai/data-block'

// The pieces of an assistant message (odd/tasks/ai-experience.md T2c, boards A and D). Everything the model or a tool
// produced reaches the page as React text, never as markup.

export interface Step { name: string; label: string; detail?: string; startedAt: number; ms?: number }

/** The assistant's avatar: a soft accent disc with the sparkles. */
export function Mark({ size = 'sm' }: { size?: 'sm' | 'lg' }) {
  return (
    <span data-mark className={cn('grid flex-none place-items-center rounded-full bg-accent-soft text-accent-ink', size === 'lg' ? 'h-10 w-10' : 'h-6 w-6')}>
      <Sparkles className={size === 'lg' ? 'h-5 w-5' : 'h-3.5 w-3.5'} strokeWidth={1.5} aria-hidden="true" />
    </span>
  )
}

const seconds = (ms: number) => `${formatNumber(ms / 1000, { decimals: 1 })} s`

export function ToolSteps({ steps }: { steps: Step[] }) {
  return (
    <ol aria-label="Actividad del asistente" className="m-0 grid list-none gap-0.5 p-0 text-[13px]">
      {steps.map((s, i) => {
        const running = s.ms === undefined
        return (
          <li key={i} data-state={running ? 'running' : 'done'} className="flex min-h-[22px] items-center gap-2 text-ink-2">
            {running ? (
              <Loader2 className="h-3.5 w-3.5 flex-none animate-spin text-accent-ink" strokeWidth={1.5} aria-hidden="true" />
            ) : (
              <span className="grid h-4 w-4 flex-none place-items-center rounded-full bg-ok-soft text-ok">
                <Check className="h-[11px] w-[11px]" strokeWidth={2} aria-hidden="true" />
              </span>
            )}
            <span>{running ? s.label : s.label.replace(/…$/, '')}</span>
            {s.detail && <span className="min-w-0 truncate text-ink-3">{`· ${s.detail}`}</span>}
            {!running && <span className="ml-auto whitespace-nowrap text-xs text-ink-3">{seconds(s.ms!)}</span>}
          </li>
        )
      })}
    </ol>
  )
}

/** Gain is --ok, loss is --danger, zero is plain ink and unknown is muted, as everywhere in Warren. */
const tone = (n: number | null) => (n === null ? 'text-ink-3' : n > 0 ? 'text-ok' : n < 0 ? 'text-danger' : '')
const shortTicker = (t: string) => t.slice(t.lastIndexOf(':') + 1)
const prefix = (t: string) => (t.includes(':') ? t.slice(0, t.indexOf(':')).toUpperCase() : null)

function QuoteCard({ q }: { q: QuoteItem }) {
  const stale = isPriceStale(q.updatedAt ?? undefined)
  const market = prefix(q.ticker)
  return (
    <article aria-label={`Cotización ${q.ticker}`} className="grid gap-0.5 rounded-md border border-line bg-surface px-3 py-2.5">
      <div className="flex items-baseline gap-1.5">
        <b className="font-semibold">{shortTicker(q.ticker)}</b>
        {market && <small className="text-xs text-ink-3">{market}</small>}
      </div>
      <div className="whitespace-nowrap font-medium">{`${q.currency} ${formatNumber(q.price)}`}</div>
      <div className="flex items-center gap-1 whitespace-nowrap text-xs text-ink-3">
        <span className={cn('mr-0.5 font-medium', tone(q.changePct))}>{formatPct(q.changePct, { digits: 1 })}</span>
        <span aria-hidden="true" className={cn('h-1.5 w-1.5 rounded-full', stale ? 'bg-warn-dot' : 'bg-ok-dot')} />
        {formatAge(q.updatedAt ?? undefined)}
      </div>
    </article>
  )
}

/** A long list shows its first cards and folds the rest behind a button: up to 20 quotes would push the answer away. */
function Folded<T>({ items, limit, grid, render }: { items: T[]; limit: number; grid: string; render: (item: T, i: number) => React.ReactNode }) {
  const [all, setAll] = useState(false)
  const shown = all ? items : items.slice(0, limit)
  return (
    <>
      <div className={grid}>{shown.map(render)}</div>
      {items.length > limit && (
        <button type="button" aria-expanded={all} onClick={() => setAll(a => !a)} className="mt-2 inline-flex min-h-8 items-center text-[13px] font-medium text-accent-ink hover:underline max-[819px]:min-h-11">
          {all ? 'Ver menos' : `Ver todas (${items.length})`}
        </button>
      )}
    </>
  )
}

/**
 * S7: only external data is a source. A quiet collapsed line under the answer (provider and age of the oldest quote) that
 * expands to the quote cards; several blocks of one answer share it. The user's own data is never shown here.
 */
export function Sources({ blocks }: { blocks: DataBlock[] }) {
  const [open, setOpen] = useState(false)
  const id = useId()
  const quotes = blocks.filter(b => b.kind === 'quotes')
  if (!quotes.length) return null
  const items = quotes.flatMap(b => b.items)
  const times = items.flatMap(q => (q.updatedAt && !Number.isNaN(Date.parse(q.updatedAt)) ? [Date.parse(q.updatedAt)] : []))
  const age = times.length ? ` · cotizaciones de ${formatAge(new Date(Math.min(...times)).toISOString())}` : ''
  return (
    <section className="grid gap-2">
      <button
        type="button"
        aria-expanded={open}
        aria-controls={id}
        onClick={() => setOpen(o => !o)}
        className="inline-flex min-h-8 w-fit max-w-full items-center gap-1 rounded-md text-left text-xs text-ink-3 hover:text-ink-2 max-[819px]:min-h-11"
      >
        <ChevronRight className={cn('h-3.5 w-3.5 flex-none transition-transform', open && 'rotate-90')} strokeWidth={1.5} aria-hidden="true" />
        <span>{`Fuentes · ${quotes[0].source}${age}`}</span>
      </button>
      {open && (
        <div id={id}>
          <Folded items={items} limit={6} grid="grid grid-cols-[repeat(auto-fill,minmax(120px,1fr))] gap-2" render={(q, i) => <QuoteCard key={`${q.ticker}-${i}`} q={q} />} />
        </div>
      )}
    </section>
  )
}

const NOTICE_TONE = {
  neutral: 'bg-neutral-soft text-neutral',
  warn: 'bg-warn-soft text-warn',
  danger: 'bg-danger-soft text-danger',
}

/** The refusal (neutral), the retraction (warn) and an error (danger, with retry). Only the error is an alert. */
export function Notice({ kind, title, children, onRetry }: {
  kind: 'refusal' | 'retract' | 'error'
  title?: string
  children: React.ReactNode
  onRetry?: () => void
}) {
  const t = kind === 'refusal' ? 'neutral' : kind === 'retract' ? 'warn' : 'danger'
  const Icon = kind === 'refusal' ? Info : kind === 'retract' ? Undo2 : AlertTriangle
  return (
    <div data-notice={kind} role={kind === 'error' ? 'alert' : 'status'} className={cn('flex items-start gap-2.5 rounded-md px-3 py-2.5 text-[13px] leading-[1.45]', NOTICE_TONE[t])}>
      <Icon className="mt-0.5 h-4 w-4 flex-none" strokeWidth={1.5} aria-hidden="true" />
      <div className="min-w-0">
        {title && <b className="mb-0.5 block text-sm font-semibold">{title}</b>}
        {children}
        {onRetry && (
          <div className="mt-2">
            <button type="button" onClick={onRetry} className="inline-flex min-h-8 items-center gap-1.5 rounded-md border border-line-strong bg-surface px-3 text-[13px] font-medium text-ink hover:bg-hover max-[819px]:min-h-11">
              <RefreshCw className="h-3.5 w-3.5" strokeWidth={1.5} aria-hidden="true" />Reintentar
            </button>
          </div>
        )}
      </div>
    </div>
  )
}

/** The fixed "this is an opinion" text: a quiet footnote, set apart from the answer. */
export function AdviceNote({ children }: { children: React.ReactNode }) {
  return (
    <div data-notice="advice" className="flex items-start gap-1.5 border-t border-line pt-2 text-xs leading-[1.45] text-ink-3">
      <Info className="mt-px h-3.5 w-3.5 flex-none" strokeWidth={1.5} aria-hidden="true" />
      <span>{children}</span>
    </div>
  )
}
