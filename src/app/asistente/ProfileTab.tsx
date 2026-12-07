'use client'

import { useEffect, useId, useRef, useState } from 'react'
import { Check, Pencil, Sparkles, Trash2, X } from 'lucide-react'
import { toast } from 'sonner'
import { api } from '@/components/ons/portfolios/api'
import { ErrorNotice, SkeletonRows, field, iconButton, label, primaryButton, secondaryButton, textLink } from '@/components/strategies/ui'
import { InlineConfirm } from '@/components/ui/InlineConfirm'
import {
  CURRENCIES, CURRENCY_LABEL, EXPERIENCE_LABEL, EXPERIENCES, FREE_TEXT_MAX, HORIZON_LABEL, HORIZONS, LEVEL_HELP, LEVEL_LABEL, LEVELS, NOTE_MAX,
  NOTES_MAX, OBJECTIVE_LABEL, OBJECTIVES, RISK_ANSWER, RISK_QUESTION, RISKS,
  type Currency, type Experience, type Horizon, type Level, type Note, type Objective, type Profile, type Risk,
} from '@/lib/ai/profile'
import { cn } from '@/lib/utils'
import { NOT_CONFIGURED } from './SettingsTab'

// odd/tasks/ai-experience.md S18, S19 (T10b): the investor profile the assistant reads, the recommendation level the user chose and
// the notes the assistant proposed (and the user confirmed). The notice about the AI comes first and says it verbatim.

export const AI_NOTICE =
  'Esto lo lee tu asistente de IA para adaptar sus respuestas. Una IA puede equivocarse: no es asesoramiento financiero y las decisiones son tuyas. Se guarda en tu cuenta y lo podés borrar cuando quieras.'

interface Form {
  objective: Objective | null
  horizon: Horizon | null
  risk: Risk | null
  experience: Experience | null
  currency: Currency | null
  freeText: string
  recommendationLevel: Level
}
const EMPTY: Form = { objective: null, horizon: null, risk: null, experience: null, currency: null, freeText: '', recommendationLevel: 'opinion' }
const toForm = (p: Profile): Form => ({
  objective: p.objective, horizon: p.horizon, risk: p.risk, experience: p.experience, currency: p.currency, freeText: p.freeText, recommendationLevel: p.recommendationLevel,
})
const COUNT_FROM = 400
const cardTitle = 'flex items-center gap-2.5 text-base font-semibold leading-tight'
const when = (iso: string) => new Date(iso).toLocaleDateString('es-AR', { day: '2-digit', month: '2-digit' })

function Card({ id, title, aside, children }: { id: string; title: string; aside?: React.ReactNode; children: React.ReactNode }) {
  return (
    <section aria-labelledby={id} className="grid gap-4 rounded-md border border-line bg-surface p-4">
      <div className="flex flex-wrap items-baseline justify-between gap-x-3 gap-y-1">
        <h2 id={id} className={cardTitle}>{title}</h2>
        {aside}
      </div>
      {children}
    </section>
  )
}

/** The notice about the AI: first and prominent, before anything the user can fill in. */
function AiNotice() {
  return (
    <section data-ai-notice aria-label="Sobre la IA" className="flex items-start gap-3 rounded-md border border-line bg-accent-soft p-4">
      <span className="grid h-8 w-8 flex-none place-items-center rounded-full bg-surface text-accent-ink">
        <Sparkles className="h-4 w-4" strokeWidth={1.5} aria-hidden="true" />
      </span>
      <p className="min-w-0 text-sm font-medium leading-[1.5] text-ink">{AI_NOTICE}</p>
    </section>
  )
}

/** One question with radio cards: a fieldset with its legend, native radios (arrow keys move inside the group), and "Quitar" to take the answer back. */
function Choices<T extends string>({ name, legend, hideLegend, clear, value, onChange, options, min = '10rem' }: {
  name: string
  legend: string
  /** The card around the group already says it: keep the legend for screen readers only. */
  hideLegend?: boolean
  /** Accessible name of the button that takes the answer back; none for a group that always has one. */
  clear?: string
  value: T | null
  onChange: (v: T | null) => void
  options: { value: T; label: string; help?: string; chip?: string }[]
  /** The narrowest a card gets before the grid wraps. */
  min?: string
}) {
  return (
    <fieldset className="grid min-w-0 gap-2">
      <legend className={cn(label, 'mb-2 p-0', hideLegend && 'sr-only')}>{legend}</legend>
      <div className="grid gap-2" style={{ gridTemplateColumns: `repeat(auto-fill, minmax(min(100%, ${min}), 1fr))` }}>
        {options.map(o => {
          const checked = o.value === value
          return (
            <label key={o.value} className={cn(
              'flex min-h-11 cursor-pointer items-start gap-2.5 rounded-lg border bg-surface p-3 has-[:focus-visible]:outline has-[:focus-visible]:outline-2 has-[:focus-visible]:outline-offset-2 has-[:focus-visible]:outline-ring',
              checked ? 'border-ring shadow-[0_0_0_1px_var(--ring)]' : 'border-line-strong hover:border-ink-3',
            )}>
              <input type="radio" name={name} value={o.value} checked={checked} onChange={() => onChange(o.value)} className="sr-only" />
              <span aria-hidden="true" className={cn('mt-0.5 grid h-4 w-4 flex-none place-items-center rounded-full border', checked ? 'border-ring' : 'border-line-strong')}>
                {checked && <i className="h-2 w-2 rounded-full bg-accent" />}
              </span>
              <span className="grid min-w-0 gap-0.5 text-sm">
                <span className="flex flex-wrap items-center gap-x-2 font-medium text-ink">
                  <span>{o.label}</span>
                  {o.chip && <span className="rounded-full bg-neutral-soft px-2 py-px text-xs font-medium text-neutral">{o.chip}</span>}
                </span>
                {o.help && <span className="text-[13px] text-ink-3">{o.help}</span>}
              </span>
            </label>
          )
        })}
      </div>
      {clear && value !== null && <button type="button" aria-label={clear} onClick={() => onChange(null)} className={cn(textLink, 'justify-self-start')}>Quitar</button>}
    </fieldset>
  )
}

const options = <T extends string>(list: readonly T[], labels: Record<T, string>) => list.map(value => ({ value, label: labels[value] }))

/** One note: its text, when it was added, and Editar / Borrar. Every change is saved by itself, not with the form. */
function NoteRow({ note, onChange }: { note: Note; onChange: (notes: Note[]) => void }) {
  const [editing, setEditing] = useState(false)
  const [text, setText] = useState(note.text)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const id = useId()

  const edit = () => { setText(note.text); setError(null); setEditing(true) }
  const fail = (status: number, message: string) => setError(status === 503 ? NOT_CONFIGURED : message)

  const save = async () => {
    if (!text.trim() || busy) return
    setBusy(true); setError(null)
    const r = await api<{ notes: Note[] }>('/api/ai/profile/notes', { method: 'PATCH', body: { id: note.id, text: text.trim() } })
    setBusy(false)
    if (!r.ok) { fail(r.status, r.error); return }
    setEditing(false)
    onChange(r.data.notes)
  }
  const remove = async () => {
    setBusy(true); setError(null)
    const r = await api<{ notes: Note[] }>(`/api/ai/profile/notes?id=${encodeURIComponent(note.id)}`, { method: 'DELETE' })
    setBusy(false)
    if (!r.ok) { fail(r.status, r.error); return }
    onChange(r.data.notes)
  }

  return (
    <li data-note className="grid gap-2 border-b border-line py-3 last:border-b-0 last:pb-0 first:pt-0">
      {editing ? (
        <div className="grid gap-2">
          <label htmlFor={id} className="sr-only">Editar nota</label>
          <input
            id={id} type="text" maxLength={NOTE_MAX} autoComplete="off" autoFocus value={text} className={field}
            onChange={ev => setText(ev.target.value)}
            onKeyDown={ev => {
              if (ev.key === 'Enter') { ev.preventDefault(); save() }
              else if (ev.key === 'Escape') { ev.preventDefault(); ev.stopPropagation(); setEditing(false); setError(null) }
            }}
          />
          <div className="flex flex-wrap items-center gap-2">
            <button type="button" aria-label="Guardar nota" className={cn(secondaryButton, 'px-3')} disabled={busy || !text.trim()} onClick={save}>
              <Check className="h-4 w-4" strokeWidth={1.5} aria-hidden="true" />Guardar
            </button>
            <button type="button" aria-label="Cancelar edición" className={cn(secondaryButton, 'px-3')} disabled={busy} onClick={() => { setEditing(false); setError(null) }}>
              <X className="h-4 w-4" strokeWidth={1.5} aria-hidden="true" />Cancelar
            </button>
            <span className="text-xs text-ink-3">{text.length}/{NOTE_MAX}</span>
          </div>
        </div>
      ) : (
        // Wraps: the "¿Borrar la nota?" question does not fit beside a phone-width text, so it drops to its own line.
        <div className="flex flex-wrap items-start gap-x-1">
          <div className="min-w-[min(100%,12rem)] flex-1">
            <p data-note-text className="m-0 whitespace-pre-wrap break-words text-sm text-ink">{note.text}</p>
            <p className="m-0 mt-0.5 text-xs text-ink-3">Anotada el {when(note.createdAt)}</p>
          </div>
          <button type="button" aria-label={`Editar nota: ${note.text}`} className={iconButton} disabled={busy} onClick={edit}>
            <Pencil className="h-4 w-4" strokeWidth={1.5} aria-hidden="true" />
          </button>
          <span data-confirm className="ml-auto">
            <InlineConfirm question="¿Borrar la nota?" confirmLabel="Sí, borrar" onConfirm={remove} busy={busy} triggerLabel={`Borrar nota: ${note.text}`} triggerClassName={iconButton} className="px-1">
              <Trash2 className="h-4 w-4" strokeWidth={1.5} aria-hidden="true" />
            </InlineConfirm>
          </span>
        </div>
      )}
      {error && <p role="alert" className="m-0 rounded bg-danger-soft px-2 py-1.5 text-[13px] text-danger">{error}</p>}
    </li>
  )
}

/** `active`: the tab is shown. The profile is read the first time it is, and the tab stays mounted after, so unsaved edits survive a change of tab. */
export default function ProfileTab({ active = true }: { active?: boolean }) {
  const [phase, setPhase] = useState<'loading' | 'ready' | 'error' | 'unavailable'>('loading')
  const [loadError, setLoadError] = useState<string | null>(null)
  const [saved, setSaved] = useState<Form | null>(null) // null: no profile stored yet
  const [form, setForm] = useState<Form>(EMPTY)
  const [notes, setNotes] = useState<Note[]>([])
  const [error, setError] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const started = useRef(false)

  const apply = (p: Profile | null) => {
    setSaved(p && toForm(p)); setForm(p ? toForm(p) : EMPTY); setNotes(p?.notes ?? []); setError(null)
  }
  const load = async () => {
    setPhase('loading'); setLoadError(null)
    const r = await api<{ profile: Profile | null }>('/api/ai/profile')
    if (r.ok) { apply(r.data.profile); setPhase('ready') }
    else if (r.status === 503) setPhase('unavailable')
    else { setLoadError(r.error); setPhase('error') }
  }
  useEffect(() => {
    if (active && !started.current) { started.current = true; load() }
  }, [active])

  const set = <K extends keyof Form>(key: K, value: Form[K]) => setForm(f => ({ ...f, [key]: value }))
  const fail = (status: number, message: string) => setError(status === 503 ? NOT_CONFIGURED : message)
  const dirty = JSON.stringify(form) !== JSON.stringify(saved ?? EMPTY)

  const submit = async (ev: React.FormEvent) => {
    ev.preventDefault()
    setBusy(true); setError(null)
    const r = await api<{ profile: Profile }>('/api/ai/profile', { method: 'PUT', body: form })
    setBusy(false)
    if (!r.ok) { fail(r.status, r.error); return }
    setSaved(toForm(r.data.profile)); setForm(toForm(r.data.profile)); setNotes(r.data.profile.notes)
    toast.success('Perfil guardado')
  }
  const remove = async () => {
    setBusy(true); setError(null)
    const r = await api<void>('/api/ai/profile', { method: 'DELETE' })
    setBusy(false)
    if (!r.ok) { fail(r.status, r.error); return }
    apply(null)
    toast.success('Perfil borrado')
  }

  const hasProfile = saved !== null || notes.length > 0
  return (
    <div className="grid max-w-[980px] grid-cols-[minmax(0,1fr)] gap-4">
      <AiNotice />
      {phase === 'unavailable' && <ErrorNotice>{NOT_CONFIGURED}</ErrorNotice>}
      {phase === 'error' && <ErrorNotice onRetry={load}>{loadError}</ErrorNotice>}
      {phase === 'loading' && <SkeletonRows label="Cargando el perfil" rows={3} />}

      {phase === 'ready' && (
        <>
          <form onSubmit={submit} className="grid min-w-0 gap-4">
            {error && <ErrorNotice>{error}</ErrorNotice>}

            <Card id="ai-profile-about" title="Sobre vos">
              <Choices name="ai-objective" legend="Objetivo" clear="Quitar objetivo" value={form.objective} onChange={v => set('objective', v)} options={options(OBJECTIVES, OBJECTIVE_LABEL)} />
              <Choices name="ai-horizon" legend="Plazo" clear="Quitar plazo" value={form.horizon} onChange={v => set('horizon', v)} options={options(HORIZONS, HORIZON_LABEL)} />
              <Choices name="ai-risk" legend={RISK_QUESTION} clear="Quitar respuesta de riesgo" value={form.risk} onChange={v => set('risk', v)} options={options(RISKS, RISK_ANSWER)} min="14rem" />
              <Choices name="ai-experience" legend="Experiencia como inversor" clear="Quitar experiencia" value={form.experience} onChange={v => set('experience', v)} options={options(EXPERIENCES, EXPERIENCE_LABEL)} />
              <Choices name="ai-currency" legend="Moneda en la que pensás" clear="Quitar moneda" value={form.currency} onChange={v => set('currency', v)} options={options(CURRENCIES, CURRENCY_LABEL)} />
              <div className="grid gap-1.5">
                <label htmlFor="ai-free-text" className={label}>Algo más que quieras que sepa</label>
                <textarea
                  id="ai-free-text" rows={4} maxLength={FREE_TEXT_MAX} value={form.freeText} onChange={ev => set('freeText', ev.target.value)}
                  aria-describedby={form.freeText.length >= COUNT_FROM ? 'ai-free-text-count' : undefined}
                  placeholder="Ej.: cobro un sueldo fijo y quiero ir sumando de a poco."
                  className={cn(field, 'min-h-24 resize-y py-2')}
                />
                {form.freeText.length >= COUNT_FROM && <p id="ai-free-text-count" className="m-0 text-right text-xs tabular-nums text-ink-3">{form.freeText.length}/{FREE_TEXT_MAX}</p>}
              </div>
            </Card>

            <Card id="ai-profile-level" title="Cuánta recomendación querés">
              <Choices
                name="ai-level" legend="Cuánta recomendación querés" hideLegend value={form.recommendationLevel} onChange={v => v && set('recommendationLevel', v)} min="16rem"
                options={LEVELS.map(value => ({ value, label: LEVEL_LABEL[value], help: LEVEL_HELP[value], ...(value === 'opinion' && { chip: 'Por defecto' }) }))}
              />
            </Card>

            <div className="flex flex-wrap items-center justify-between gap-3 rounded-md border border-line bg-surface-2 px-4 py-3">
              <span className="text-[13px] text-ink-3">
                {dirty ? 'Cambios sin guardar' : saved === null ? 'Todavía no guardaste tu perfil' : 'Sin cambios pendientes'}
              </span>
              <span className="flex flex-wrap items-center gap-2 max-[819px]:w-full max-[819px]:flex-col-reverse max-[819px]:items-stretch">
                {hasProfile && (
                  <InlineConfirm question="¿Borrar tu perfil y tus notas?" confirmLabel="Sí, borrar" onConfirm={remove} busy={busy}>
                    Borrar perfil
                  </InlineConfirm>
                )}
                <button type="submit" className={primaryButton} disabled={busy}>Guardar</button>
              </span>
            </div>
          </form>

          <Card id="ai-notes-title" title="Notas que recuerda" aside={<span className="text-[13px] text-ink-3">{notes.length} de {NOTES_MAX}</span>}>
            <p className="m-0 text-[13px] text-ink-3">Las propone tu asistente en el chat cuando le contás algo duradero, y solo se guardan si vos lo confirmás. Podés corregirlas o borrarlas.</p>
            {notes.length === 0 ? (
              <p className="m-0 text-sm text-ink-2">Todavía no hay notas. Cuando le cuentes algo duradero a tu asistente en el chat, te ofrece guardarlo acá.</p>
            ) : (
              <ul className="m-0 grid list-none p-0">
                {notes.map(n => <NoteRow key={n.id} note={n} onChange={setNotes} />)}
              </ul>
            )}
          </Card>
        </>
      )}
    </div>
  )
}
