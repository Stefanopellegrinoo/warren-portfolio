'use client'

import Link from 'next/link'
import { useState } from 'react'
import { toast } from 'sonner'
import { AlertTriangle, Bell, Check, Loader2, X } from 'lucide-react'
import { api } from '@/components/ons/portfolios/api'
import { textLink } from '@/components/strategies/ui'
import { Button } from '@/components/ui/button'
import { conditionText, timeframeLabel } from '@/lib/chart/alerts'
import type { AlertCreate } from '@/lib/chart/alert-condition'
import { cn } from '@/lib/utils'

const RESOLVED = 'Esa propuesta ya se resolvió.'
const CREATE_FAILED = 'No se pudo crear la alerta.'
const UNKNOWN = 'No pude confirmar si la alerta se creó. Revisá tus alertas antes de crearla de nuevo.'

export type ProposalStatus = 'pending' | 'created' | 'cancelled'
export interface Proposal { proposalId: string; alert: AlertCreate; status: ProposalStatus }

/**
 * An alert the model proposed (odd/tasks/ai-assistant.md S5). Nothing is created until "Crear alerta" is
 * clicked, and that claims the proposal first (PATCH created, so a reopened chat or a second click cannot create it
 * twice), then POSTs its `alert` to the existing price-alerts route, which validates it, and reverts the claim
 * (PATCH pending) only when it answered 4xx (certainly not created); on a 5xx or a network failure the outcome is unknown.
 */
export default function AlertProposalCard({ chatId, proposal }: { chatId: string; proposal: Proposal }) {
  const [status, setStatus] = useState<ProposalStatus>(proposal.status)
  const [error, setError] = useState<string | null>(null)
  const [busy, setBusy] = useState<'create' | 'cancel' | null>(null)
  const [resolved, setResolved] = useState(false)
  const { alert } = proposal
  const resolve = (next: ProposalStatus) =>
    api<void>(`/api/ai/chats/${encodeURIComponent(chatId)}/proposals/${encodeURIComponent(proposal.proposalId)}`, { method: 'PATCH', body: { status: next } })

  const create = async () => {
    setBusy('create'); setError(null)
    const claim = await resolve('created')
    if (!claim.ok) {
      setBusy(null)
      if (claim.status === 409) { setError(RESOLVED); setResolved(true); return } // resolved elsewhere: outcome unknown, no buttons
      setError(claim.status === 0 ? CREATE_FAILED : claim.error)
      return
    }
    const r = await api<unknown>('/api/price-alerts', { method: 'POST', body: alert })
    if (!r.ok) {
      setBusy(null)
      // A 5xx or a lost response may hide a created alert (the insert can succeed and a later step throw): keep the
      // claim, show no buttons and let the user check their alerts. Only a 4xx proves nothing was created.
      if (r.status < 400 || r.status >= 500) { setError(UNKNOWN); setResolved(true); return }
      // ponytail: if this revert fails too, the stored proposal says created with no alert behind it (buttons stay
      // visible this session; a reopened chat shows it as created). Upgrade path: create the alert server-side.
      await resolve('pending')
      setError(r.error)
      return
    }
    setBusy(null); setStatus('created')
    toast.success('Alerta creada')
  }

  const cancel = async () => {
    setBusy('cancel'); setError(null)
    const r = await resolve('cancelled')
    setBusy(null)
    if (!r.ok) { setError(r.error); return }
    setStatus('cancelled')
  }

  const condition = conditionText(alert)
  const failed = error !== null && !busy
  const pending = !resolved && status === 'pending'
  // A resolved proposal with an error is an unknown outcome (a 5xx or a proposal settled elsewhere), not a certain failure.
  const title = failed ? (resolved ? 'No se pudo confirmar' : 'No se pudo crear la alerta') : status === 'created' ? 'Alerta creada' : status === 'cancelled' ? 'Propuesta cancelada' : 'Propuesta de alerta'
  const tone = failed ? 'bg-danger-soft text-danger' : status === 'created' ? 'bg-ok-soft text-ok' : status === 'cancelled' ? 'bg-neutral-soft text-neutral' : ''
  const Icon = failed ? AlertTriangle : status === 'created' ? Check : status === 'cancelled' ? X : Bell
  const badge = failed || status === 'cancelled' ? null
    : status === 'created' ? { text: 'Activa', cls: 'bg-ok-soft text-ok', dot: 'bg-ok-dot' }
    : busy === 'create' ? { text: 'Creando…', cls: 'bg-neutral-soft text-neutral', dot: 'bg-neutral-dot' }
    : { text: 'Sin crear', cls: 'bg-warn-soft text-warn', dot: 'bg-warn-dot' }
  return (
    <section role="group" aria-label={`Propuesta de alerta para ${alert.ticker}`} aria-busy={busy === 'create' || undefined} className="overflow-hidden rounded-md border border-line bg-surface text-sm">
      <header className={cn('flex items-center gap-2 border-b border-line px-3 py-2.5 font-semibold', tone)}>
        <Icon className="h-4 w-4 flex-none" strokeWidth={1.5} aria-hidden="true" />
        <span>{title}</span>
        {badge && (
          <span data-badge className={cn('ml-auto inline-flex h-[22px] items-center gap-1.5 whitespace-nowrap rounded-full px-2 text-xs font-medium', badge.cls)}>
            <i aria-hidden="true" className={cn('h-1.5 w-1.5 rounded-full', badge.dot)} />{badge.text}
          </span>
        )}
      </header>
      <dl className="m-0 grid grid-cols-[auto_1fr] gap-x-4 gap-y-1 px-3 py-2.5">
        <dt className="text-[13px] text-ink-3">Activo</dt>
        <dd className="m-0 text-right font-medium">{alert.ticker}</dd>
        <dt className="text-[13px] text-ink-3">Condición</dt>
        <dd className="m-0 text-right font-medium">{condition}</dd>
        {alert.timeframe && (
          <>
            <dt className="text-[13px] text-ink-3">Intervalo</dt>
            <dd className="m-0 text-right font-medium">{timeframeLabel(alert.timeframe)}</dd>
          </>
        )}
      </dl>
      {status === 'cancelled' && <p className="px-3 pb-2.5 text-ink-2">No se creó ninguna alerta. Podés pedírmela de nuevo cuando quieras.</p>}
      {error && <p role="alert" className="mx-3 mb-2.5 rounded bg-danger-soft px-2 py-1.5 text-[13px] text-danger">{error}</p>}
      {pending && (
        <footer className="flex flex-wrap items-center justify-between gap-2 border-t border-line bg-surface-2 px-3 py-2.5 max-[819px]:flex-col max-[819px]:items-stretch">
          <span className="text-xs text-ink-3 max-[819px]:order-2">
            {busy === 'create' ? 'Creando la alerta…' : failed ? 'Tu propuesta sigue acá.' : 'No se crea nada hasta que confirmes.'}
          </span>
          <div className="ml-auto flex gap-2 max-[819px]:ml-0 max-[819px]:w-full max-[819px]:[&>*]:flex-1">
            <Button type="button" size="sm" variant="outline" onClick={cancel} disabled={!!busy}>Cancelar</Button>
            <Button type="button" size="sm" onClick={create} disabled={!!busy}>
              {busy === 'create' ? <><Loader2 className="h-3.5 w-3.5 animate-spin" strokeWidth={1.5} aria-hidden="true" />Creando</> : 'Crear alerta'}
            </Button>
          </div>
        </footer>
      )}
      {status === 'created' && !resolved && (
        <footer className="flex flex-wrap items-center justify-between gap-2 border-t border-line bg-surface-2 px-3 py-1.5">
          <span className="text-xs text-ink-3">Aparece en tu lista de alertas.</span>
          <Link href="/strategies" className={textLink}>Ver en Alertas</Link>
        </footer>
      )}
    </section>
  )
}
