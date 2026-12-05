'use client'

import { useEffect, useRef, useState } from 'react'
import { Check, Info, Loader2, Search, ShieldCheck } from 'lucide-react'
import { toast } from 'sonner'
import { api } from '@/components/ons/portfolios/api'
import { ErrorNotice, SkeletonRows, field, label, page, pageTitle, primaryButton, secondaryButton, textLink } from '@/components/strategies/ui'
import { InlineConfirm } from '@/components/ui/InlineConfirm'
import { cn } from '@/lib/utils'

// odd/tasks/ai-assistant.md S1, S2: provider, model and API key of the user's own assistant. The key goes to
// the server and never comes back: the browser only learns `hasKey`.
interface Provider { id: string; label: string; note?: string }
interface Settings { provider: string; model: string; hasKey: boolean; updatedAt: string }
interface View { providers: Provider[]; settings: Settings | null }
interface Model { id: string; name: string }

const NOT_CONFIGURED = 'El asistente no está configurado en este servidor.'
const KEY_REQUIRED = 'Ingresá la API key del proveedor.'
const SECURITY = 'Se guarda cifrada y nunca vuelve al navegador; el servidor la usa para llamar al modelo.'
const cardTitle = 'flex items-center gap-2.5 text-base font-semibold leading-tight'
const asideTitle = 'mb-2 text-xs font-medium uppercase tracking-[0.06em] text-ink-3'

/** One numbered step of the form (board E): a flat surface with its heading. */
function Card({ n, id, title, children }: { n: number; id: string; title: string; children: React.ReactNode }) {
  return (
    <section aria-labelledby={id} className="grid gap-3 rounded-md border border-line bg-surface p-4">
      <h2 id={id} className={cardTitle}>
        <span aria-hidden="true" className="grid h-[22px] w-[22px] flex-none place-items-center rounded-full bg-neutral-soft text-xs font-medium text-neutral">{n}</span>
        {title}
      </h2>
      {children}
    </section>
  )
}

function StatusChip({ ok, children }: { ok: boolean; children: React.ReactNode }) {
  return (
    <span className={cn('inline-flex items-center gap-1.5 rounded-full px-2 py-0.5 text-[13px] font-medium', ok ? 'bg-ok-soft text-ok' : 'bg-neutral-soft text-neutral')}>
      <i aria-hidden="true" className={cn('h-1.5 w-1.5 rounded-full', ok ? 'bg-ok-dot' : 'bg-neutral-dot')} />
      {children}
    </span>
  )
}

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
  const [listLoading, setListLoading] = useState(false)
  const [query, setQuery] = useState('')
  const [activeId, setActiveId] = useState<string | null>(null)
  const keyboardMoved = useRef(false)

  const apply = (v: View) => {
    setProviders(v.providers)
    setSaved(v.settings)
    setProvider(v.settings?.provider ?? v.providers[0]?.id ?? '')
    setModel(v.settings?.model ?? '')
    setApiKey(''); setReplacing(false); setModels(null); setModelsError(null); setQuery(''); setActiveId(null)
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
    setProvider(id); setModels(null); setModelsError(null); setError(null); setQuery(''); setActiveId(null)
    if (saved?.provider === id) setModel(saved.model)
  }

  const loadModels = async () => {
    setBusy(true); setListLoading(true); setModelsError(null); setError(null)
    const r = await api<{ models: Model[] }>('/api/ai/models', { method: 'POST', body: { provider, ...(typedKey && { apiKey: typedKey }) } })
    setBusy(false); setListLoading(false)
    if (r.ok) { setModels(r.data.models); setQuery(''); setActiveId(null) }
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

  const canLoad = !showKeyInput || !!typedKey
  // The saved id stays selectable even when the provider's list does not have it.
  const all = models ? (model && !models.some(m => m.id === model) ? [{ id: model, name: model }, ...models] : models) : []
  const q = query.trim().toLowerCase()
  const shown = q ? all.filter(m => m.id.toLowerCase().includes(q) || m.name.toLowerCase().includes(q)) : all
  const active = shown.find(m => m.id === activeId) ?? shown.find(m => m.id === model) ?? shown[0]
  const optionId = (m: Model) => `ai-model-opt-${shown.indexOf(m)}`
  const dirty = !!saved && (provider !== saved.provider || model.trim() !== saved.model || !!typedKey)

  useEffect(() => {
    if (!keyboardMoved.current || !active) return
    keyboardMoved.current = false
    document.getElementById(`ai-model-opt-${shown.indexOf(active)}`)?.scrollIntoView?.({ block: 'nearest' })
  })

  const choose = (id: string) => { setModel(id); setQuery(''); setActiveId(null) }
  const onSearchKey = (e: React.KeyboardEvent) => {
    if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
      e.preventDefault()
      if (!shown.length) return
      const i = Math.max(0, shown.indexOf(active!)) + (e.key === 'ArrowDown' ? 1 : -1)
      keyboardMoved.current = true
      setActiveId(shown[Math.min(shown.length - 1, Math.max(0, i))].id)
    } else if (e.key === 'Enter') {
      e.preventDefault() // Enter picks the highlighted model, it does not save the form
      if (active) choose(active.id)
    } else if (e.key === 'Escape' && query) {
      e.preventDefault(); setQuery(''); setActiveId(null)
    }
  }

  return (
    <div className={page}>
      <h1 className={pageTitle}>Asistente IA</h1>
      <p className="mb-6 mt-2 max-w-[60ch] text-ink-2">
        Elegí el proveedor y el modelo, y pegá tu propia clave de API. El asistente vive en un panel lateral de toda la app: conoce tu cartera y puede armar alertas, que solo se crean cuando las confirmás.
      </p>

      {unavailable && <ErrorNotice>{NOT_CONFIGURED}</ErrorNotice>}
      {loadError && <ErrorNotice onRetry={load}>{loadError}</ErrorNotice>}
      {!providers && !unavailable && !loadError && <SkeletonRows label="Cargando configuración" rows={3} />}

      {providers && (
        <div className="grid max-w-[980px] grid-cols-[minmax(0,1fr)_300px] items-start gap-6 max-[819px]:grid-cols-1">
          <form onSubmit={submit} className="grid min-w-0 gap-4">
            {error && <ErrorNotice>{error}</ErrorNotice>}

            <Card n={1} id="ai-step-provider" title="Proveedor">
              <fieldset className="min-w-0">
                <legend className="sr-only">Proveedor</legend>
                <div className="grid grid-cols-2 gap-3 max-[819px]:grid-cols-1">
                  {providers.map(p => {
                    const checked = p.id === provider
                    return (
                      <label key={p.id} className={cn(
                        'block cursor-pointer rounded-lg border bg-surface p-3 has-[:focus-visible]:outline has-[:focus-visible]:outline-2 has-[:focus-visible]:outline-offset-2 has-[:focus-visible]:outline-ring',
                        checked ? 'border-ring shadow-[0_0_0_1px_var(--ring)]' : 'border-line-strong hover:border-ink-3',
                      )}>
                        <input type="radio" name="ai-provider" value={p.id} checked={checked} onChange={() => changeProvider(p.id)}
                          aria-describedby={checked && p.note ? 'ai-provider-note' : undefined} className="sr-only" />
                        <span className="flex items-start gap-2.5">
                          <span aria-hidden="true" className={cn('mt-0.5 grid h-4 w-4 flex-none place-items-center rounded-full border', checked ? 'border-ring' : 'border-line-strong')}>
                            {checked && <i className="h-2 w-2 rounded-full bg-accent" />}
                          </span>
                          <span className="min-w-0 font-semibold text-ink">{p.label}</span>
                        </span>
                        {checked && p.note && (
                          <span id="ai-provider-note" className="mt-2 flex items-start gap-1.5 text-[13px] text-warn">
                            <Info className="mt-0.5 h-3.5 w-3.5 flex-none" strokeWidth={1.5} aria-hidden="true" />
                            <span>{p.note}</span>
                          </span>
                        )}
                      </label>
                    )
                  })}
                </div>
              </fieldset>
            </Card>

            <Card n={2} id="ai-step-model" title="Modelo">
              {listLoading ? (
                <div role="status" aria-busy="true" className="grid gap-2">
                  <span className="flex items-center gap-2 text-sm text-ink-2">
                    <Loader2 className="h-4 w-4 animate-spin" strokeWidth={1.5} aria-hidden="true" />Cargando modelos…
                  </span>
                  <span aria-hidden="true" className="grid gap-1.5">
                    {[70, 55, 62].map(w => <span key={w} style={{ width: `${w}%` }} className="block h-5 animate-pulse rounded bg-surface-2" />)}
                  </span>
                </div>
              ) : models ? (
                <div className="group grid gap-2 rounded-lg border border-line bg-surface p-1.5">
                  <div className="relative">
                    <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-ink-3" strokeWidth={1.5} aria-hidden="true" />
                    <input type="text" role="combobox" aria-label="Buscar modelo" aria-expanded="true" aria-controls="ai-model-list" aria-autocomplete="list"
                      aria-activedescendant={active ? optionId(active) : undefined} autoComplete="off" spellCheck={false}
                      className={cn(field, 'pl-9')} placeholder="Buscar modelo…" value={query}
                      onChange={e => { setQuery(e.target.value); setActiveId(null) }} onKeyDown={onSearchKey} />
                  </div>
                  <ul id="ai-model-list" role="listbox" aria-label="Modelos" className="m-0 max-h-60 list-none overflow-y-auto p-0">
                    {shown.map(m => {
                      const selected = m.id === model
                      return (
                        <li key={m.id} id={optionId(m)} role="option" aria-selected={selected}
                          onMouseDown={e => e.preventDefault()} onClick={() => choose(m.id)}
                          className={cn(
                            'flex min-h-8 cursor-pointer items-center gap-2 rounded-md px-2 text-sm text-ink hover:bg-hover max-[819px]:min-h-11',
                            selected && 'font-medium',
                            m === active && 'group-focus-within:bg-hover group-focus-within:outline group-focus-within:outline-2 group-focus-within:-outline-offset-2 group-focus-within:outline-ring',
                          )}>
                          <span className="min-w-0 flex-1 break-words">{m.name}</span>
                          {m.name !== m.id && <span className="min-w-0 break-all font-mono text-xs text-ink-3">{m.id}</span>}
                          {selected && <Check className="h-4 w-4 flex-none text-accent-ink" strokeWidth={1.5} aria-hidden="true" />}
                        </li>
                      )
                    })}
                  </ul>
                  <div role="status" className="border-t border-line px-2 pb-0.5 pt-1.5 text-[13px] text-ink-2">
                    {shown.length ? (
                      <span className="text-xs text-ink-3">{all.length} modelos · ¿No ves el tuyo? Escribí su id en el buscador.</span>
                    ) : (
                      <span>
                        Ningún modelo coincide con “{query.trim()}”.{' '}
                        {query.trim() && <button type="button" className={textLink} onClick={() => choose(query.trim())}>Usar “{query.trim()}” como id del modelo</button>}
                      </span>
                    )}
                  </div>
                </div>
              ) : (
                <div className="grid gap-1.5">
                  {modelsError && <ErrorNotice onRetry={canLoad ? loadModels : undefined}>{modelsError}</ErrorNotice>}
                  <label htmlFor="ai-model" className={label}>Id del modelo</label>
                  <input id="ai-model" type="text" autoComplete="off" spellCheck={false} className={field} value={model} onChange={e => setModel(e.target.value)} placeholder="Cargá la lista o escribí el id del modelo" />
                  {modelsError && <p className="text-[13px] text-ink-3">Podés escribir el id del modelo a mano y guardar igual.</p>}
                </div>
              )}
              <div className="flex flex-wrap items-center gap-3">
                <button type="button" className={secondaryButton} onClick={loadModels} disabled={busy || !canLoad} aria-describedby={canLoad ? undefined : 'ai-models-why'}>Cargar modelos</button>
                {!canLoad && <p id="ai-models-why" className="text-[13px] text-ink-3">Para cargar la lista, ingresá primero tu API key (paso 3).</p>}
              </div>
            </Card>

            <Card n={3} id="ai-step-key" title="API key">
              {showKeyInput ? (
                <div className="grid gap-1.5">
                  <label htmlFor="ai-key" className={label}>{replacing ? 'Nueva API key' : 'API key'}</label>
                  <input id="ai-key" type="password" autoComplete="off" spellCheck={false} className={cn(field, 'font-mono')} value={apiKey} onChange={e => setApiKey(e.target.value)} aria-describedby="ai-key-help" placeholder="Pegá tu clave acá" />
                  {replacing && (
                    <p className="text-[13px] text-ink-3">
                      Reemplaza a la guardada cuando guardes.{' '}
                      <button type="button" className={textLink} onClick={() => { setReplacing(false); setApiKey('') }}>Cancelar reemplazo</button>
                    </p>
                  )}
                </div>
              ) : (
                <div className="flex flex-wrap items-center gap-3">
                  <span id="ai-key" role="status"><StatusChip ok>API key guardada</StatusChip></span>
                  <button type="button" className={cn(secondaryButton, 'ml-auto')} onClick={() => setReplacing(true)}>Reemplazar</button>
                </div>
              )}
              <p id="ai-key-help" className="flex items-start gap-1.5 text-[13px] text-ink-3">
                <ShieldCheck className="mt-0.5 h-3.5 w-3.5 flex-none" strokeWidth={1.5} aria-hidden="true" />
                <span>{SECURITY}</span>
              </p>
            </Card>

            <div className="flex flex-wrap items-center justify-between gap-3 rounded-md border border-line bg-surface-2 px-4 py-3">
              <span className="text-[13px] text-ink-3">
                {saved ? (dirty ? 'Cambios sin guardar' : 'Sin cambios pendientes') : 'Todavía no guardaste la configuración'}
              </span>
              <span className="flex flex-wrap items-center gap-2 max-[819px]:w-full max-[819px]:flex-col-reverse max-[819px]:items-stretch">
                {saved && (
                  <InlineConfirm question="¿Borrar la configuración y la API key?" confirmLabel="Sí, borrar" onConfirm={remove} busy={busy}>
                    Borrar configuración
                  </InlineConfirm>
                )}
                <button type="submit" className={primaryButton} disabled={busy}>Guardar</button>
              </span>
            </div>
          </form>

          <aside aria-label="Estado" className="grid gap-4">
            <div className="rounded-md border border-line bg-surface p-4">
              <h2 className={asideTitle}>Estado</h2>
              <p className="mb-2"><StatusChip ok={!!saved}>{saved ? 'Configurado' : 'Sin configurar'}</StatusChip></p>
              <dl className="grid grid-cols-[auto_1fr] gap-x-3 gap-y-1 text-sm">
                <dt className="text-ink-3">Proveedor</dt>
                <dd className="m-0 break-words text-right">{saved ? (providers.find(p => p.id === saved.provider)?.label ?? saved.provider) : '—'}</dd>
                <dt className="text-ink-3">Modelo</dt>
                <dd className="m-0 break-all text-right">{saved?.model || '—'}</dd>
                <dt className="text-ink-3">Clave</dt>
                <dd className="m-0 text-right">{saved?.hasKey ? 'Guardada' : 'Sin clave'}</dd>
              </dl>
            </div>
            <div className="rounded-md border border-line bg-surface p-4">
              <h2 className={asideTitle}>Qué ve y qué hace</h2>
              <ul className="m-0 list-disc pl-[18px] text-sm text-ink-2">
                <li>Lee tu cartera, cotizaciones, operaciones y alertas.</li>
                <li>No opera ni mueve dinero.</li>
                <li>Crea una alerta solo cuando la confirmás.</li>
              </ul>
            </div>
          </aside>
        </div>
      )}
    </div>
  )
}
