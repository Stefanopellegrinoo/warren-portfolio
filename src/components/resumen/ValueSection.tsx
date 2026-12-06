import { TrendingDown, TrendingUp } from 'lucide-react'
import ExplainButton from '@/components/assistant/ExplainButton'
import { explainQuestion, headlineDefinition, type HeadlineFigure } from '@/lib/ai/explain'
import { formatNumber, formatPct } from '@/lib/utils'
import type { Currency } from '@/lib/multicurrency'
import type { Headline } from '@/lib/resumen/currency'

const tone = (n: number) => (n > 0 ? 'text-ok' : n < 0 ? 'text-danger' : 'text-ink')

function Figure({ label, ask, children }: { label: string; ask?: React.ReactNode; children: React.ReactNode }) {
  return (
    <div className="min-w-0">
      <dt className="text-[13px] text-ink-3">{label}</dt>
      <dd className="mt-1 text-lg font-semibold tabular-nums leading-tight">{children}{ask && <span className="ml-1.5">{ask}</span>}</dd>
    </div>
  )
}

/**
 * What the "Explicar" buttons need to say how the figures were worked out: which branch of `headline()` made them (with the
 * currency views, or the engine's dollars) and the selected currency. None, no buttons (odd/tasks/ai-experience.md T6, S5).
 */
export interface ExplainContext { hasViews: boolean; currency: Currency }

/** The answer to "how much do I have and how did today go", above everything else. */
export default function ValueSection({ figures: f, explain }: { figures: Headline; explain?: ExplainContext }) {
  const DayIcon = f.dayPnl < 0 ? TrendingDown : TrendingUp
  // The question carries the figure as the screen shows it, with its currency.
  const money = (n: number, sign = false) => `${f.prefix} ${formatNumber(n, sign ? { sign } : undefined)}`
  const ask = (figure: HeadlineFigure, label: string, shown: string) => explain && (
    <ExplainButton label={label} question={explainQuestion(label, shown, headlineDefinition(figure, explain.hasViews, explain.currency))} />
  )
  const openAsk = ask('open', 'Resultado abierto', `${money(f.openPnl, true)} (${formatPct(f.openPnlPct)})`)
  return (
    <section aria-labelledby="h-valor" className="rounded-lg border border-line bg-surface p-5 lg:p-6">
      <div className="grid gap-6 min-[1180px]:grid-cols-[minmax(0,1.3fr)_minmax(0,2fr)] min-[1180px]:items-end">
        <div className="min-w-0">
          <div className="flex items-center gap-1.5">
            <h2 id="h-valor" className="text-[13px] font-medium text-ink-3">Valor de la cartera</h2>
            {ask('total', 'Valor de la cartera', money(f.total))}
          </div>
          <strong className="mt-1 block font-serif text-[2.5rem] font-normal leading-[1.05] tracking-[-0.015em] tabular-nums max-[480px]:text-[2rem] lg:text-5xl">
            {f.prefix} {formatNumber(f.total)}
          </strong>
          <div className="mt-3 flex flex-wrap items-center gap-x-2">
            <p className={`inline-flex flex-wrap items-center gap-x-2 gap-y-1 rounded-md px-2.5 py-1.5 text-base font-semibold tabular-nums ${f.dayPnl < 0 ? 'bg-danger-soft' : f.dayPnl > 0 ? 'bg-ok-soft' : 'bg-neutral-soft'} ${tone(f.dayPnl)}`}>
              <DayIcon className="h-4 w-4 shrink-0" strokeWidth={2} aria-hidden="true" />
              <span className="whitespace-nowrap">{formatNumber(f.dayPnl, { sign: true })}</span>{' '}
              <span className="whitespace-nowrap">({formatPct(f.dayPnlPct)})</span>
              {/* The chip reads as today's move; a screen reader needs the word. */}
              <span className="sr-only">hoy</span>
            </p>
            {ask('day', 'Resultado de hoy', `${money(f.dayPnl, true)} (${formatPct(f.dayPnlPct)})`)}
          </div>
        </div>

        <dl className="grid grid-cols-2 gap-x-4 gap-y-4 border-t border-line pt-5 sm:grid-cols-3 min-[1180px]:border-l min-[1180px]:border-t-0 min-[1180px]:pl-6 min-[1180px]:pt-0">
          <Figure label="Resultado abierto">
            <span className={tone(f.openPnl)}>
              <span className="whitespace-nowrap">{formatNumber(f.openPnl, { sign: true })}</span>{' '}
              {/* The button stays with the percentage when the figure wraps, never alone on a line. */}
              <span className="whitespace-nowrap">
                <small className="text-sm font-medium">{formatPct(f.openPnlPct)}</small>
                {openAsk && <span className="ml-1.5">{openAsk}</span>}
              </span>
            </span>
          </Figure>
          <Figure label={f.realizedLabel} ask={ask('realized', f.realizedLabel, money(f.realized, true))}>
            <span className={tone(f.realized)}>{formatNumber(f.realized, { sign: true })}</span>
          </Figure>
          <div className="col-span-2 sm:col-span-1">
            <Figure label="Costo + caja" ask={ask('capital', 'Costo + caja', money(f.capital))}>{formatNumber(f.capital)}</Figure>
          </div>
        </dl>
      </div>
    </section>
  )
}
