'use client'

import { useState } from 'react'
import { toast } from 'sonner'
import { Bell, Check, X } from 'lucide-react'
import { api } from '@/components/ons/portfolios/api'
import { Button } from '@/components/ui/button'
import { conditionText, timeframeLabel } from '@/lib/chart/alerts'
import type { AlertCreate } from '@/lib/chart/alert-condition'

export type ProposalStatus = 'pending' | 'created' | 'cancelled'
export interface Proposal { proposalId: string; alert: AlertCreate; status: ProposalStatus }

/**
 * An alert the model proposed (odd/tasks/ai-assistant.md S5). Nothing is created until "Crear alerta" is
 * clicked: that POSTs the proposal's `alert` to the existing price-alerts route, which validates it.
 */
export default function AlertProposalCard({ chatId, proposal }: { chatId: string; proposal: Proposal }) {
  const [status, setStatus] = useState<ProposalStatus>(proposal.status)
  const [error, setError] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const { alert } = proposal
  const resolve = (next: 'created' | 'cancelled') =>
    api<void>(`/api/ai/chats/${encodeURIComponent(chatId)}/proposals/${encodeURIComponent(proposal.proposalId)}`, { method: 'PATCH', body: { status: next } })

  const create = async () => {
    setBusy(true); setError(null)
    const r = await api<unknown>('/api/price-alerts', { method: 'POST', body: alert })
    if (!r.ok) { setBusy(false); setError(r.error); return }
    // The alert exists now: a failed bookkeeping PATCH must not make it look uncreated.
    await resolve('created')
    setBusy(false); setStatus('created')
    toast.success('Alerta creada')
  }

  const cancel = async () => {
    setBusy(true); setError(null)
    const r = await resolve('cancelled')
    setBusy(false)
    if (!r.ok) { setError(r.error); return }
    setStatus('cancelled')
  }

  const condition = conditionText(alert)
  return (
    <div role="group" aria-label={`Propuesta de alerta para ${alert.ticker}`} className="grid gap-2 rounded-md border border-line bg-surface-2 p-3 text-sm">
      <div className="flex items-center gap-2 font-medium">
        <Bell className="h-4 w-4 flex-none text-ink-2" strokeWidth={1.5} aria-hidden="true" />
        <span>{alert.ticker}</span>
      </div>
      <p className="text-ink-2">{condition}</p>
      {alert.timeframe && <p className="text-[13px] text-ink-3">Intervalo: {timeframeLabel(alert.timeframe)}</p>}
      {error && <p role="alert" className="rounded bg-danger-soft px-2 py-1.5 text-[13px] text-danger">{error}</p>}
      {status === 'pending' ? (
        <div className="flex flex-wrap gap-2">
          <Button type="button" size="sm" onClick={create} disabled={busy}>Crear alerta</Button>
          <Button type="button" size="sm" variant="ghost" onClick={cancel} disabled={busy}>Cancelar</Button>
        </div>
      ) : (
        <p role="status" className="flex items-center gap-1.5 text-[13px] font-medium text-ink-2">
          {status === 'created' ? <Check className="h-4 w-4" strokeWidth={1.5} aria-hidden="true" /> : <X className="h-4 w-4" strokeWidth={1.5} aria-hidden="true" />}
          {status === 'created' ? 'Alerta creada' : 'Propuesta cancelada'}
        </p>
      )}
    </div>
  )
}
