'use client'

import { useEffect, useState } from 'react'
import { Check, Copy } from 'lucide-react'
import { api } from '@/components/ons/portfolios/api'
import { SectionHead } from '@/components/resumen/ui'
import { ErrorNotice, SkeletonRows, field, label, page, pageTitle, primaryButton, secondaryButton } from '@/components/strategies/ui'
import { InlineConfirm } from '@/components/ui/InlineConfirm'

// odd/tasks/agent-cli.md S1: personal tokens for the read-only `warren` CLI.
interface AgentToken { id: string; name: string; prefix: string; created_at: string }

const createdOn = (iso: string) => new Date(iso).toLocaleDateString('es-AR', { day: '2-digit', month: '2-digit', year: 'numeric' })

export default function AgentsPage() {
  const [tokens, setTokens] = useState<AgentToken[] | null>(null)
  const [loadError, setLoadError] = useState<string | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [name, setName] = useState('')
  const [busy, setBusy] = useState(false)
  // The value lives only in this state: it is gone once dismissed or when the page unmounts.
  const [created, setCreated] = useState<string | null>(null)
  const [copied, setCopied] = useState(false)

  const load = async () => {
    setLoadError(null)
    const r = await api<{ tokens: AgentToken[] }>('/api/agent-tokens')
    if (r.ok) setTokens(r.data.tokens)
    else setLoadError(r.error)
  }
  useEffect(() => { load() }, [])

  const create = async (e: React.FormEvent) => {
    e.preventDefault()
    setBusy(true); setError(null)
    const r = await api<AgentToken & { token: string }>('/api/agent-tokens', { method: 'POST', body: { name: name.trim() } })
    setBusy(false)
    if (!r.ok) { setError(r.error); return }
    const { token, ...row } = r.data
    setTokens(prev => [row, ...(prev ?? [])])
    setCreated(token); setCopied(false); setName('')
  }

  const revoke = async (id: string) => {
    setBusy(true); setError(null)
    const r = await api<void>(`/api/agent-tokens/${encodeURIComponent(id)}`, { method: 'DELETE' })
    setBusy(false)
    if (!r.ok) { setError(r.error); return }
    setTokens(prev => (prev ?? []).filter(t => t.id !== id))
  }

  const copy = async () => {
    try {
      await navigator.clipboard.writeText(created!)
      setCopied(true)
    } catch {
      setError('No se pudo copiar. Seleccioná el token y copialo a mano.')
    }
  }

  return (
    <div className={page}>
      <div className="mb-6">
        <h1 className={pageTitle}>Agentes de IA</h1>
        <p className="mt-1 max-w-[70ch] text-ink-3">
          Los agentes de IA leen tu cartera desde la terminal con el comando <code>warren</code> y un token personal.
          Los tokens son de solo lectura: resumen, posiciones, cotizaciones, operaciones y alertas. Podés revocar cada uno cuando quieras.
        </p>
      </div>

      <form onSubmit={create} className="mb-6 flex flex-wrap items-end gap-3">
        <div className="grid gap-1.5 max-[819px]:w-full">
          <label htmlFor="token-name" className={label}>Nombre</label>
          <input id="token-name" className={`${field} w-72 max-[819px]:w-full`} value={name} onChange={e => setName(e.target.value)}
            required maxLength={60} placeholder="Por ejemplo, Claude en mi notebook" autoComplete="off" />
        </div>
        <button type="submit" className={`${primaryButton} max-[819px]:w-full`} disabled={busy}>Crear token</button>
      </form>

      {error && <div className="mb-6"><ErrorNotice>{error}</ErrorNotice></div>}

      {created && (
        <div role="status" aria-label="Token creado" className="mb-8 grid gap-3 rounded-md border border-accent bg-surface-2 p-4">
          <p className="text-sm font-medium">Copiá el token ahora: no se va a volver a mostrar.</p>
          <code className="block break-all rounded bg-surface px-3 py-2 text-sm">{created}</code>
          <div className="flex flex-wrap gap-2">
            <button type="button" className={secondaryButton} onClick={copy}>
              {copied ? <Check className="h-4 w-4" strokeWidth={1.5} aria-hidden="true" /> : <Copy className="h-4 w-4" strokeWidth={1.5} aria-hidden="true" />}
              {copied ? 'Copiado' : 'Copiar'}
            </button>
            <button type="button" className={secondaryButton} onClick={() => setCreated(null)}>Listo, ya lo guardé</button>
          </div>
        </div>
      )}

      <section aria-labelledby="h-tokens">
        <SectionHead id="h-tokens" title="Tus tokens" count={tokens?.length} />
        {!tokens && !loadError && <SkeletonRows label="Cargando tokens" rows={2} />}
        {loadError && <div className="pt-3"><ErrorNotice onRetry={load}>{loadError}</ErrorNotice></div>}
        {tokens?.length === 0 && <p className="py-6 text-ink-2">Todavía no creaste tokens.</p>}
        {!!tokens?.length && (
          <ul>
            {tokens.map(t => (
              <li key={t.id} className="flex min-h-[60px] flex-wrap items-center justify-between gap-3 border-b border-line py-3 last:border-b-0">
                <span className="min-w-0">
                  <span className="block font-semibold">{t.name}</span>
                  <small className="block text-[13px] text-ink-3">
                    <code>wpt_{t.prefix}…</code> · Creado el {createdOn(t.created_at)}
                  </small>
                </span>
                <InlineConfirm question="¿Revocar el token?" confirmLabel="Sí, revocar" onConfirm={() => revoke(t.id)} busy={busy} triggerLabel={`Revocar ${t.name}`}>
                  Revocar
                </InlineConfirm>
              </li>
            ))}
          </ul>
        )}
      </section>
    </div>
  )
}
