'use client'

import { useEffect, useState } from 'react'
import { api } from '@/components/ons/portfolios/api'
import { SectionHead } from '@/components/resumen/ui'
import { SkeletonRows } from '@/components/strategies/ui'
import { cn, formatNumber, PORTFOLIO_TIMEZONE } from '@/lib/utils'

// odd/tasks/ai-experience.md S9 (T5b): the live plan meters of OpenCode Go (GET /api/ai/plan, T5a).
interface Meter { window: 'rolling' | 'weekly' | 'monthly'; percent: number; status: 'ok' | 'rate-limited'; resetsAt: string }
interface Plan { provider: string; meters: Meter[] | null; error?: string }

const LABELS: Record<Meter['window'], string> = { rolling: 'Últimas 5 horas', weekly: 'Esta semana', monthly: 'Este mes' }
export const PLAN_ERROR = 'No pudimos leer el uso de tu plan.'

const resetFormat = new Intl.DateTimeFormat('es-AR', {
  timeZone: PORTFOLIO_TIMEZONE, weekday: 'short', day: 'numeric', month: 'numeric', hour: '2-digit', minute: '2-digit', hourCycle: 'h23',
})
/** "lun 8/12, 21:00" in Argentina, or '' when the date is unreadable. */
function resetText(iso: string): string {
  const at = new Date(iso)
  if (Number.isNaN(at.getTime())) return ''
  const p = Object.fromEntries(resetFormat.formatToParts(at).map(x => [x.type, x.value]))
  return `Se reinicia ${p.weekday.replace('.', '')} ${p.day}/${p.month}, ${p.hour}:${p.minute}`
}

function MeterRow({ meter }: { meter: Meter }) {
  const label = LABELS[meter.window]
  const limited = meter.status === 'rate-limited'
  const percent = Math.round(Math.min(100, Math.max(0, meter.percent)))
  const reset = resetText(meter.resetsAt)
  return (
    <li className="min-w-0">
      <div className="flex items-baseline justify-between gap-3">
        <span className="text-sm text-ink-2">{label}</span>
        <span className={cn('text-base font-medium tabular-nums', limited ? 'text-danger' : 'text-ink')}>{formatNumber(percent, { decimals: 0 })} %</span>
      </div>
      <div
        role="progressbar" aria-label={label} aria-valuenow={percent} aria-valuemin={0} aria-valuemax={100}
        aria-valuetext={limited ? `${percent} %, llegaste al límite` : `${percent} %`}
        className="mt-1.5 h-2 overflow-hidden rounded-full bg-surface-2"
      >
        <div className={cn('h-full rounded-full', limited ? 'bg-danger-dot' : 'bg-accent')} style={{ width: `${percent}%` }} />
      </div>
      <p className="mt-1.5 text-[13px] text-ink-3">
        {limited && <span className="font-medium text-danger">Llegaste al límite{reset && '. '}</span>}
        {reset}
      </p>
    </li>
  )
}

/** The plan card. Independent of the rest of Estadísticas: loads alone and never hides the stats when it fails. */
export default function PlanCard() {
  // undefined = loading; null = nothing to show (no meters for this provider, or the assistant is not configured)
  const [plan, setPlan] = useState<Plan | null | undefined>(undefined)
  useEffect(() => {
    let live = true
    api<Plan>('/api/ai/plan').then(r => {
      if (!live) return
      if (r.ok) setPlan(r.data)
      else setPlan(r.status === 409 || r.status === 503 ? null : { provider: '', meters: null, error: PLAN_ERROR })
    })
    return () => { live = false }
  }, [])

  if (plan === undefined) return <SkeletonRows label="Cargando tu plan" rows={1} />
  if (!plan) return null
  if (plan.error) return <p className="text-[13px] text-ink-3">{PLAN_ERROR}</p>
  if (!plan.meters) return null
  return (
    <section aria-labelledby="ai-usage-plan">
      <SectionHead id="ai-usage-plan" title="Tu plan" />
      <ul className="m-0 mt-3 grid list-none grid-cols-1 gap-x-6 gap-y-4 rounded-md border border-line bg-surface p-4 min-[820px]:grid-cols-3">
        {plan.meters.map(m => <MeterRow key={m.window} meter={m} />)}
      </ul>
    </section>
  )
}
