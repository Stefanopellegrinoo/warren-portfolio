'use client'

import { useEffect, useState } from 'react'
import { toast } from 'sonner'
import { api } from '@/components/ons/portfolios/api'
import { ErrorNotice, SkeletonRows, field, label, page, pageTitle, primaryButton, secondaryButton } from '@/components/strategies/ui'
import { InlineConfirm } from '@/components/ui/InlineConfirm'

// odd/tasks/ai-assistant.md S1, S2: provider, model and API key of the user's own assistant. The key goes to
// the server and never comes back: the browser only learns `hasKey`.
interface Provider { id: string; label: string; note?: string }
interface Settings { provider: string; model: string; hasKey: boolean; updatedAt: string }
interface View { providers: Provider[]; settings: Settings | null }
interface Model { id: string; name: string }

const NOT_CONFIGURED = 'El asistente no está configurado en este servidor.'
const KEY_REQUIRED = 'Ingresá la API key del proveedor.'

export default function AssistantSettingsPage() {
  const [providers, setProviders] = useState<Provider[] | null>(null)
  const [saved, setSaved] = useState<Settings | null>(null)
  const [loadError, setLoadError] = useState<string | null>(null)
  const [unavailable, setUnavailable] = useState(false)
  const [provider, setProvider] = useState('')
  const [model, setModel] = useState('')
  const [apiKey, setApiKey] = useState('')
  const [replacing, setReplacing] = useState(false)
  const [models, setModels] = useState<Model[] | null>(null)
  const [modelsError, setModelsError] = useState<string | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)

  const apply = (v: View) => {
    setProviders(v.providers)
    setSaved(v.settings)
    setProvider(v.settings?.provider ?? v.providers[0]?.id ?? '')
    setModel(v.settings?.model ?? '')
    setApiKey(''); setReplacing(false); setModels(null); setModelsError(null)
  }

  const load = async () => {
    setLoadError(null)
    const r = await api<View>('/api/ai/settings')
    if (r.ok) apply(r.data)
    else if (r.status === 503) setUnavailable(true)
    else setLoadError(r.error)
  }
  useEffect(() => { load() }, [])

  // The stored key belongs to the saved provider: with another one the user types a new key.
  const hasStoredKey = !!saved?.hasKey && saved.provider === provider
  const showKeyInput = !hasStoredKey || replacing
  const typedKey = apiKey.trim()
  const note = providers?.find(p => p.id === provider)?.note

  const fail = (status: number, message: string) => setError(status === 503 ? NOT_CONFIGURED : message)

  const changeProvider = (id: string) => {
    setProvider(id); setModels(null); setModelsError(null); setError(null)
    if (saved?.provider === id) setModel(saved.model)
  }

  const loadModels = async () => {
    setBusy(true); setModelsError(null); setError(null)
    const r = await api<{ models: Model[] }>('/api/ai/models', { method: 'POST', body: { provider, ...(typedKey && { apiKey: typedKey }) } })
    setBusy(false)
    if (r.ok) setModels(r.data.models)
    else { setModels(null); setModelsError(r.status === 503 ? NOT_CONFIGURED : r.error) }
  }

  const submit = async (e: React.FormEvent) => {
    e.preventDefault()
    if (showKeyInput && !typedKey) { setError(KEY_REQUIRED); return }
    setBusy(true); setError(null)
    const r = await api<View>('/api/ai/settings', { method: 'PUT', body: { provider, model: model.trim(), ...(typedKey && { apiKey: typedKey }) } })
    setBusy(false)
    if (!r.ok) { fail(r.status, r.error); return }
    apply(r.data)
    toast.success('Configuración guardada')
  }

  const remove = async () => {
    setBusy(true); setError(null)
    const r = await api<void>('/api/ai/settings', { method: 'DELETE' })
    setBusy(false)
    if (!r.ok) { fail(r.status, r.error); return }
    if (providers) apply({ providers, settings: null })
    toast.success('Configuración borrada')
  }

  return (
    <div className={page}>
      <h1 className={pageTitle}>Asistente IA</h1>
      <p className="mb-8 mt-2 max-w-[60ch] text-ink-2">
        Elegí tu proveedor y tu modelo y guardá tu propia API key. El asistente vive en un panel lateral de toda la app: conoce tu cartera y puede armar alertas, que solo se crean cuando las confirmás.
      </p>

      {unavailable && <ErrorNotice>{NOT_CONFIGURED}</ErrorNotice>}
      {loadError && <ErrorNotice onRetry={load}>{loadError}</ErrorNotice>}
      {!providers && !unavailable && !loadError && <SkeletonRows label="Cargando configuración" rows={3} />}

      {providers && (
        <form onSubmit={submit} className="grid max-w-[520px] gap-6">
          {error && <ErrorNotice>{error}</ErrorNotice>}

          <div className="grid gap-1.5">
            <label htmlFor="ai-provider" className={label}>Proveedor</label>
            <select id="ai-provider" className={field} value={provider} onChange={e => changeProvider(e.target.value)}>
              {providers.map(p => <option key={p.id} value={p.id}>{p.label}</option>)}
            </select>
            {note && <p className="text-[13px] text-ink-2">{note}</p>}
          </div>

          <div className="grid gap-1.5">
            <label htmlFor="ai-key" className={label}>API key</label>
            {showKeyInput ? (
              <input id="ai-key" type="password" autoComplete="off" spellCheck={false} className={field} value={apiKey} onChange={e => setApiKey(e.target.value)} aria-describedby="ai-key-help" />
            ) : (
              <div className="flex flex-wrap items-center gap-3">
                <span id="ai-key" role="status" className="text-sm font-medium">API key guardada</span>
                <button type="button" className={secondaryButton} onClick={() => setReplacing(true)}>Reemplazar</button>
              </div>
            )}
            <p id="ai-key-help" className="text-[13px] text-ink-3">
              Se guarda cifrada en el servidor y nunca se vuelve a mostrar; solo se usa para llamar al modelo.
            </p>
          </div>

          <div className="grid gap-1.5">
            <label htmlFor="ai-model" className={label}>Modelo</label>
            {models ? (
              <select id="ai-model" className={field} value={model} onChange={e => setModel(e.target.value)}>
                {!models.some(m => m.id === model) && <option value={model}>{model || 'Elegí un modelo'}</option>}
                {models.map(m => <option key={m.id} value={m.id}>{m.name}</option>)}
              </select>
            ) : (
              <input id="ai-model" type="text" autoComplete="off" spellCheck={false} className={field} value={model} onChange={e => setModel(e.target.value)} placeholder="Cargá la lista o escribí el id del modelo" />
            )}
            {modelsError && <ErrorNotice>{modelsError}</ErrorNotice>}
            <div>
              <button type="button" className={secondaryButton} onClick={loadModels} disabled={busy || (showKeyInput && !typedKey)}>Cargar modelos</button>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-3">
            <button type="submit" className={primaryButton} disabled={busy}>Guardar</button>
            {saved && (
              <InlineConfirm question="¿Borrar la configuración y la API key?" confirmLabel="Sí, borrar" onConfirm={remove} busy={busy}>
                Borrar configuración
              </InlineConfirm>
            )}
          </div>
        </form>
      )}
    </div>
  )
}
