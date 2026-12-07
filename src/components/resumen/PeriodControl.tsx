'use client'

import { Segmented } from '@/components/strategies/ui'
import { PERIODS, PERIOD_LABEL, type Period } from '@/lib/resumen/period'

// odd/tasks/ai-experience.md S14, T10a: which period the holdings' change column shows. The status sits on the same row
// as the control, so the row keeps its height while the insights load: on a phone the loading text shortens to "Cargando…" to fit
// beside the control. Only the error, whose retry button is 44 px tall there, wraps under it.

const OPTIONS = PERIODS.map(p => ({ value: p, label: p === 'ytd' ? 'En el año' : PERIOD_LABEL[p] }))

export default function PeriodControl({ period, onChange, loading, error, onRetry }: {
  period: Period
  onChange: (period: Period) => void
  /** The insights the other periods need are being read. */
  loading: boolean
  /** They could not be read: the column keeps today's change. */
  error: boolean
  onRetry: () => void
}) {
  return (
    <div className="flex min-w-0 flex-wrap items-center gap-x-3 gap-y-1 pt-3">
      <Segmented name="holdings-period" legend="Período de la variación" value={period} onChange={onChange} options={OPTIONS} />
      <p role="status" className={`min-w-0 text-[13px] text-ink-3 empty:hidden ${error ? 'max-[819px]:flex max-[819px]:min-h-11 max-[819px]:items-center' : ''}`}>
        {loading && <span>Cargando<span className="max-[819px]:sr-only"> la variación</span>…</span>}
        {error && (
          <span>
            No se pudo leer la variación.{' '}
            <button type="button" onClick={onRetry} className="inline-flex min-h-6 items-center font-medium text-accent-ink underline underline-offset-2 max-[819px]:min-h-11 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring">Reintentar</button>
          </span>
        )}
      </p>
    </div>
  )
}
