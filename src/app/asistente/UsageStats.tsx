'use client'

import { useEffect, useState } from 'react'
import dynamic from 'next/dynamic'
import { api } from '@/components/ons/portfolios/api'
import { ScrollTable } from '@/components/ons/ui'
import { SectionHead } from '@/components/resumen/ui'
import { ErrorNotice, SkeletonRows } from '@/components/strategies/ui'
import ChartPlaceholder from '@/components/charts/ChartPlaceholder'
import KpiCard from '@/components/ui/KpiCard'
import { formatNumber } from '@/lib/utils'
import { NOT_CONFIGURED } from './SettingsTab'

// odd/tasks/ai-experience.md S8: the user's own token usage of the last 30 days (GET /api/ai/usage, T4a).
interface Counts { calls: number; inputTokens: number; outputTokens: number }
interface Usage {
  totals: Counts & { questions: number }
  byDay: (Counts & { date: string })[]
  byModel: (Counts & { provider: string; model: string })[]
}

// Recharts arrives with the bars, not with the page; the placeholder holds the box.
const Bars = dynamic(() => import('./UsageBars'), { ssr: false, loading: () => <ChartPlaceholder /> })

const n = (v: number) => formatNumber(v, { decimals: 0 })
/** 'YYYY-MM-DD' (an Argentine day) -> 'dd/mm', without going through Date and its time zone. */
const ddmm = (date: string) => `${date.slice(8, 10)}/${date.slice(5, 7)}`
const th = 'py-2 pr-3 text-left font-medium'
const num = 'whitespace-nowrap py-2 pr-3 text-right tabular-nums'

export default function UsageStats() {
  const [usage, setUsage] = useState<Usage | null>(null)
  const [error, setError] = useState<string | null>(null)

  const load = async () => {
    setUsage(null); setError(null)
    const r = await api<Usage>('/api/ai/usage')
    if (r.ok) setUsage(r.data)
    else setError(r.status === 503 ? NOT_CONFIGURED : r.error)
  }
  useEffect(() => { load() }, [])

  if (error) return <ErrorNotice onRetry={load}>{error}</ErrorNotice>
  if (!usage) return <SkeletonRows label="Cargando estadísticas" rows={3} />
  if (usage.totals.calls === 0) {
    return <p className="rounded-md border border-line bg-surface p-4 text-ink-2">Todavía no usaste el asistente.</p>
  }

  const { totals } = usage
  const days = usage.byDay.map(d => ({ ...d, label: ddmm(d.date) }))
  return (
    // minmax(0,1fr): the table's min-content width must not widen the page on phones; ScrollTable scrolls instead
    <div className="grid grid-cols-[minmax(0,1fr)] gap-8">
      <dl className="m-0 grid grid-cols-2 gap-x-6 gap-y-4 rounded-md border border-line bg-surface p-4 min-[820px]:grid-cols-4">
        <KpiCard label="Preguntas" value={n(totals.questions)} />
        <KpiCard label="Llamadas al modelo" value={n(totals.calls)}>incluye la clasificación de cada pregunta</KpiCard>
        <KpiCard label="Tokens de entrada" value={n(totals.inputTokens)} />
        <KpiCard label="Tokens de salida" value={n(totals.outputTokens)} />
      </dl>

      <section aria-labelledby="ai-usage-days">
        <SectionHead id="ai-usage-days" title="Tokens por día" action={<span className="text-[13px] text-ink-3">Últimos 30 días</span>} />
        <p className="flex gap-4 pt-3 text-[13px] text-ink-2">
          <span className="inline-flex items-center gap-1.5"><i aria-hidden="true" className="h-2.5 w-2.5 rounded-sm bg-[var(--series-1)]" />Entrada</span>
          <span className="inline-flex items-center gap-1.5"><i aria-hidden="true" className="h-2.5 w-2.5 rounded-sm bg-[var(--series-2)]" />Salida</span>
        </p>
        <div className="h-[240px] pt-2 max-[819px]:h-[180px]" aria-hidden="true">
          <Bars data={days} />
        </div>
        <ul className="sr-only">
          {days.filter(d => d.calls > 0).map(d => (
            <li key={d.date}>{d.label}: {n(d.inputTokens)} tokens de entrada, {n(d.outputTokens)} de salida</li>
          ))}
        </ul>
      </section>

      <section aria-labelledby="ai-usage-models">
        <SectionHead id="ai-usage-models" title="Por proveedor y modelo" />
        <ScrollTable label="Uso por proveedor y modelo">
          <table className="w-full border-collapse text-sm">
            <thead>
              <tr className="border-b border-line-strong text-[13px] text-ink-3">
                <th scope="col" className={th}>Proveedor</th>
                <th scope="col" className={th}>Modelo</th>
                <th scope="col" className={`${th} text-right`}>Llamadas</th>
                <th scope="col" className={`${th} text-right`}>Entrada</th>
                <th scope="col" className={`${th} text-right`}>Salida</th>
              </tr>
            </thead>
            <tbody>
              {usage.byModel.map(m => (
                <tr key={`${m.provider}/${m.model}`} className="border-b border-line">
                  <td className="whitespace-nowrap py-2 pr-3">{m.provider}</td>
                  <td className="whitespace-nowrap py-2 pr-3">{m.model}</td>
                  <td className={num}>{n(m.calls)}</td>
                  <td className={num}>{n(m.inputTokens)}</td>
                  <td className={num}>{n(m.outputTokens)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </ScrollTable>
      </section>

      <p className="text-[13px] text-ink-3">Los tokens los informa tu proveedor. No mostramos costo en dinero: depende de tu plan.</p>
    </div>
  )
}
