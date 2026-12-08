'use client'

import Link from 'next/link'
import { useState } from 'react'
import { toast } from 'sonner'
import { AlertTriangle, BookmarkPlus, Check, Loader2, X } from 'lucide-react'
import { api } from '@/components/ons/portfolios/api'
import { textLink } from '@/components/strategies/ui'
import { Button } from '@/components/ui/button'
import { cn } from '@/lib/utils'
import type { ProposalStatus } from './AlertProposalCard'

const RESOLVED = 'Esa propuesta ya se resolvió.'
const SAVE_FAILED = 'No se pudo guardar la nota.'
const UNKNOWN = 'No pude confirmar si la nota se guardó. Revisá tu perfil antes de pedirla de nuevo.'

export interface NoteProposal { proposalId: string; note: { text: string }; status: ProposalStatus }

/**
 * A note about the user the model proposed for their investor profile (odd/tasks/ai-experience.md S18, T10b). Nothing is stored
 * until "Recordar" is clicked, and that claims the proposal first (PATCH created, so a reopened chat or a second click cannot store
 * it twice), then PATCHes the note to /api/ai/profile/notes, which validates it, and reverts the claim (PATCH pending) only when
 * that answered 4xx (certainly not stored); on a 5xx or a network failure the outcome is unknown, as in AlertProposalCard.
 */
export default function NoteProposalCard({ chatId, proposal }: { chatId: string; proposal: NoteProposal }) {
  const [status, setStatus] = useState<ProposalStatus>(proposal.status)
  const [error, setError] = useState<string | null>(null)
  const [busy, setBusy] = useState<'save' | 'cancel' | null>(null)
  const [resolved, setResolved] = useState(false)
  const { text } = proposal.note
  const resolve = (next: ProposalStatus) =>
    api<void>(`/api/ai/chats/${encodeURIComponent(chatId)}/proposals/${encodeURIComponent(proposal.proposalId)}`, { method: 'PATCH', body: { status: next } })

  const save = async () => {
    setBusy('save'); setError(null)
    const claim = await resolve('created')
    if (!claim.ok) {
      setBusy(null)
      if (claim.status === 409) { setError(RESOLVED); setResolved(true); return } // resolved elsewhere: outcome unknown, no buttons
      setError(claim.status === 0 ? SAVE_FAILED : claim.error)
      return
    }
    const r = await api<unknown>('/api/ai/profile/notes', { method: 'PATCH', body: { text } })
    if (!r.ok) {
      setBusy(null)
      // A 5xx or a lost response may hide a stored note: keep the claim, show no buttons and let the user check their profile.
      // Only a 4xx proves nothing was stored.
      if (r.status < 400 || r.status >= 500) { setError(UNKNOWN); setResolved(true); return }
      // ponytail: if this revert fails too, the stored proposal says created with no note behind it (buttons stay visible this
      // session; a reopened chat shows it as stored). Upgrade path: store the note server-side in the claim.
      await resolve('pending')
      setError(r.error)
      return
    }
    setBusy(null); setStatus('created')
    toast.success('Nota guardada en tu perfil')
  }

  const cancel = async () => {
    setBusy('cancel'); setError(null)
    const r = await resolve('cancelled')
    setBusy(null)
    if (!r.ok) { setError(r.error); return }
    setStatus('cancelled')
  }

  const failed = error !== null && !busy
  const pending = !resolved && status === 'pending'
  // A resolved proposal with an error is an unknown outcome (a 5xx or a proposal settled elsewhere), not a certain failure.
  const title = failed ? (resolved ? 'No se pudo confirmar' : 'No se pudo guardar la nota') : status === 'created' ? 'Anotado en tu perfil' : status === 'cancelled' ? 'No se guardó' : '¿Querés que recuerde esto?'
  const tone = failed ? 'bg-danger-soft text-danger' : status === 'created' ? 'bg-ok-soft text-ok' : status === 'cancelled' ? 'bg-neutral-soft text-neutral' : ''
  const Icon = failed ? AlertTriangle : status === 'created' ? Check : status === 'cancelled' ? X : BookmarkPlus
  // Same chip as AlertProposalCard's: where the proposal stands, beside the title.
  const badge = failed || status === 'cancelled' ? null
    : status === 'created' ? { text: 'Guardada', cls: 'bg-ok-soft text-ok', dot: 'bg-ok-dot' }
    : busy === 'save' ? { text: 'Guardando…', cls: 'bg-neutral-soft text-neutral', dot: 'bg-neutral-dot' }
    : { text: 'Sin guardar', cls: 'bg-warn-soft text-warn', dot: 'bg-warn-dot' }
  return (
    <section role="group" aria-label="Propuesta de nota para tu perfil" aria-busy={busy === 'save' || undefined} className="overflow-hidden rounded-md border border-line bg-surface text-sm">
      <header className={cn('flex items-center gap-2 border-b border-line px-3 py-2.5 font-semibold', tone)}>
        <Icon className="h-4 w-4 flex-none" strokeWidth={1.5} aria-hidden="true" />
        <span>{title}</span>
        {badge && (
          <span data-badge className={cn('ml-auto inline-flex h-[22px] items-center gap-1.5 whitespace-nowrap rounded-full px-2 text-xs font-medium', badge.cls)}>
            <i aria-hidden="true" className={cn('h-1.5 w-1.5 rounded-full', badge.dot)} />{badge.text}
          </span>
        )}
      </header>
      {/* The model's words, as text: a note is never markup. */}
      <p className="m-0 whitespace-pre-wrap break-words px-3 py-2.5 font-medium text-ink">{text}</p>
      {status === 'cancelled' && <p className="px-3 pb-2.5 text-ink-2">No lo voy a recordar.</p>}
      {error && <p role="alert" className="mx-3 mb-2.5 rounded bg-danger-soft px-2 py-1.5 text-[13px] text-danger">{error}</p>}
      {pending && (
        <footer className="flex flex-wrap items-center justify-between gap-2 border-t border-line bg-surface-2 px-3 py-2.5 max-[819px]:flex-col max-[819px]:items-stretch">
          <span className="text-xs text-ink-3 max-[819px]:order-2">
            {busy === 'save' ? 'Guardando la nota…' : failed ? 'Tu propuesta sigue acá.' : 'No se guarda nada hasta que confirmes.'}
          </span>
          <div className="ml-auto flex gap-2 max-[819px]:ml-0 max-[819px]:w-full max-[819px]:[&>*]:flex-1">
            <Button type="button" size="sm" variant="outline" onClick={cancel} disabled={!!busy}>No</Button>
            <Button type="button" size="sm" onClick={save} disabled={!!busy}>
              {busy === 'save' ? <><Loader2 className="h-3.5 w-3.5 animate-spin" strokeWidth={1.5} aria-hidden="true" />Guardando</> : 'Recordar'}
            </Button>
          </div>
        </footer>
      )}
      {status === 'created' && !resolved && (
        <footer className="flex flex-wrap items-center justify-between gap-2 border-t border-line bg-surface-2 px-3 py-1.5">
          <span className="text-xs text-ink-3">Tu asistente la va a tener en cuenta.</span>
          <Link href="/asistente?tab=perfil" className={textLink}>Ver perfil</Link>
        </footer>
      )}
    </section>
  )
}
