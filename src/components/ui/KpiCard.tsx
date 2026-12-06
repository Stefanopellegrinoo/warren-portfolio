import type { ReactNode } from 'react'
import ExplainButton from '@/components/assistant/ExplainButton'
import { cn } from '@/lib/utils'

export type FigureTone = 'ok' | 'danger' | 'warn' | 'neutral' | 'muted'

const TONES: Record<FigureTone, string> = {
  ok: 'text-ok', danger: 'text-danger', warn: 'text-warn', neutral: 'text-ink', muted: 'text-ink-3',
}

export const toneOfResult = (n: number): FigureTone => (n > 0 ? 'ok' : n < 0 ? 'danger' : 'neutral')

/**
 * One figure of a statement row: label, value and optional captions below it.
 * Renders a dt/dd group, so it must sit inside a <dl>. The value arrives
 * formatted: results carry their sign, so color is never the only cue.
 * `explain`: the question an "Explicar <label>" button asks the assistant (src/lib/ai/explain.ts); none, no button.
 * The button sits after the value, inside its dd, so the label and the value keep their place.
 */
export default function KpiCard({ label, value, tone = 'neutral', explain, children }: {
  label: string
  value: ReactNode
  tone?: FigureTone
  explain?: string
  children?: ReactNode
}) {
  return (
    <div className="min-w-0">
      <dt className="text-[13px] text-ink-3">{label}</dt>
      <dd className={cn('text-base font-medium tabular-nums', TONES[tone], explain && 'flex items-center gap-1.5')}>
        {value}
        {explain && <ExplainButton label={label} question={explain} />}
      </dd>
      {children && <dd className="mt-0.5 break-words text-[13px] text-ink-3">{children}</dd>}
    </div>
  )
}
