'use client'

import Link from 'next/link'
import { useEffect, useRef, useState, useSyncExternalStore } from 'react'
import { ArrowUp, Eye, History, KeyRound, Plus, ShieldCheck, Sparkles, Square, Trash2, X } from 'lucide-react'
import { api } from '@/components/ons/portfolios/api'
import { ErrorNotice, iconButton, primaryButton, secondaryButton, SkeletonRows, textLink } from '@/components/strategies/ui'
import { InlineConfirm } from '@/components/ui/InlineConfirm'
import { ADVICE_NOTICE, REFUSAL, RETRACTION } from '@/lib/ai/guard'
import type { DataBlock } from '@/lib/ai/data-block'
import { cn } from '@/lib/utils'
import { useChartStore } from '@/lib/store/chart-store'
import AlertProposalCard, { type Proposal } from './AlertProposalCard'
import NoteProposalCard, { type NoteProposal } from './NoteProposalCard'
import { AdviceNote, Mark, Notice, Sources, ToolSteps, type Step } from './AssistantParts'
import { clearAssistantQuestion, setAssistantBusy, useAssistantQuestion } from './open-state'
import RichText from './RichText'
import { createSseParser } from './sse'
import { assetTicker, onIsin, pageLabel, suggestionsFor } from './suggestions'

// odd/tasks/ai-assistant.md S3, S5, S6 and odd/tasks/ai-experience.md T2c: the assistant beside every page of the shell.
// 1200 px and up it is a column of the shell grid that pushes the page; under that a sheet with a scrim (a side sheet from
// 820 px, a bottom sheet below). The server contract is in ai-assistant.md: SSE events chat / text / tool / alert_proposal /
// retract / done / error, plus `data` (ai-experience.md T2a).

const MAX_CHARS = 4000
// The counter only shows near the limit.
const COUNT_FROM = 3600
const NOT_CONFIGURED = 'El asistente no está configurado en este servidor.'
const OFFLINE = 'No se pudo conectar. Revisá tu conexión y reintentá.'
const CUT = 'La respuesta se cortó. Probá de nuevo.'
const SHEET_QUERY = '(max-width: 1199px)'
const FOCUSABLE = 'button:not([disabled]), a[href], textarea:not([disabled])'

interface ChatSummary { id: string; title: string; updatedAt: string }
/**
 * `stepAt`: where in `text` the step now streaming starts (the last tool event); a retract keeps the text before it, as the
 * server keeps earlier steps. `retracted`: the retraction's message, shown as a notice after what is kept.
 * `at`: when the answer started (a stored message has none).
 */
interface Msg {
  id: string
  role: 'user' | 'assistant'
  text: string
  proposals?: Proposal[]
  noteProposals?: NoteProposal[]
  data?: DataBlock[]
  steps?: Step[]
  retracted?: string
  error?: string | null
  stepAt?: number
  at?: number
}
interface Notice { text: string; settings?: boolean }
type Phase = 'loading' | 'unavailable' | 'error' | 'setup' | 'ready'

const TOOL_STATUS: Record<string, string> = {
  get_portfolio: 'Consultando tu cartera…',
  get_quotes: 'Consultando cotizaciones…',
  get_transactions: 'Revisando tus operaciones…',
  get_closed_trades: 'Revisando tus operaciones cerradas…',
  get_price_alerts: 'Revisando tus alertas…',
  propose_price_alert: 'Armando una alerta…',
  propose_profile_note: 'Armando una nota…',
  get_fundamentals: 'Leyendo el balance…',
  get_on_details: 'Leyendo la ON…',
  get_performance: 'Revisando tu rendimiento…',
  get_ar_context: 'Leyendo el contexto argentino…',
  get_news: 'Leyendo las noticias…',
}
const toolStatus = (name: string) => TOOL_STATUS[name] ?? 'Consultando tus datos…'

/** What the page tells the model: the path, the asset page's ticker (an ON page's ISIN) and (on Gráficos) the chart's symbol. */
function contextOf(pathname: string, chartSymbol: string) {
  const ticker = assetTicker(pathname) ?? onIsin(pathname)
  return {
    path: pathname,
    ...(ticker && { ticker }),
    ...(pathname.startsWith('/trading') && chartSymbol && { chartSymbol }),
  }
}

const when = (iso: string) => new Date(iso).toLocaleDateString('es-AR', { day: '2-digit', month: '2-digit' })
const clock = (at: number) => new Date(at).toLocaleTimeString('es-AR', { hour: '2-digit', minute: '2-digit', hour12: false })

/** Steps still running are done now: the next event proves the tool finished. */
const finish = (steps: Step[] | undefined, now: number) => steps?.map(s => (s.ms === undefined ? { ...s, ms: now - s.startedAt } : s))

const short = (t: string) => t.slice(t.lastIndexOf(':') + 1)
function dataDetail(block: DataBlock) {
  const names = block.items.slice(0, 3).map(i => short(i.ticker)).join(', ')
  return block.items.length > 3 ? `${names}…` : names
}

/** A stored refusal, retraction or advice notice is recognised by its fixed text. */
function parts(m: Msg): { prose: string; retract?: string; refusal?: boolean; advice?: boolean } {
  const text = m.text.trim()
  if (m.retracted !== undefined) return { prose: m.text, retract: m.retracted }
  if (text === RETRACTION) return { prose: '', retract: RETRACTION }
  if (text === REFUSAL) return { prose: '', refusal: true }
  if (text.endsWith(ADVICE_NOTICE)) return { prose: text.slice(0, -ADVICE_NOTICE.length).trimEnd(), advice: true }
  return { prose: m.text }
}

/** Whether the window is narrower than 1200 px, where the panel is a modal sheet. Docked on the server and in jsdom. */
function useSheet() {
  return useSyncExternalStore(
    onChange => {
      const mq = typeof window.matchMedia === 'function' ? window.matchMedia(SHEET_QUERY) : null
      mq?.addEventListener('change', onChange)
      return () => mq?.removeEventListener('change', onChange)
    },
    () => typeof window.matchMedia === 'function' && window.matchMedia(SHEET_QUERY).matches,
    () => false,
  )
}

/** `column`: the empty state's stacked list; otherwise one row that scrolls sideways, so the follow-ups never take the conversation's room. */
function Chips({ items, onPick, column = false }: { items: string[]; onPick: (text: string) => void; column?: boolean }) {
  return (
    <div role="group" aria-label="Sugerencias" className={cn('flex gap-2', column ? 'flex-col items-start' : '-mx-1 overflow-x-auto px-1 py-1')}>
      {items.map(s => (
        <button key={s} type="button" onClick={() => onPick(s)} className={cn('inline-flex min-h-8 items-center gap-1.5 rounded-full border border-line-strong bg-surface px-3 py-1 text-left text-[13px] text-ink hover:bg-hover max-[819px]:min-h-11', !column && 'flex-none whitespace-nowrap')}>
          <Sparkles className="h-3.5 w-3.5 flex-none text-accent-ink" strokeWidth={1.5} aria-hidden="true" />{s}
        </button>
      ))}
    </div>
  )
}

const sectionLabel = 'text-xs font-medium uppercase tracking-[0.06em] text-ink-3'

export default function AssistantPanel({ open, onClose, pathname }: { open: boolean; onClose: () => void; pathname: string }) {
  const chartSymbol = useChartStore(s => s.symbol)
  const sheet = useSheet()
  const [phase, setPhase] = useState<Phase>('loading')
  const [chats, setChats] = useState<ChatSummary[]>([])
  const [view, setView] = useState<'chat' | 'list'>('chat')
  const [chatId, setChatId] = useState<string | null>(null)
  const [messages, setMessages] = useState<Msg[]>([])
  const [text, setText] = useState('')
  const [sending, setSending] = useState(false)
  const [done, setDone] = useState(false)
  const [notice, setNotice] = useState<Notice | null>(null)
  const panel = useRef<HTMLElement>(null)
  const input = useRef<HTMLTextAreaElement>(null)
  const closeBtn = useRef<HTMLButtonElement>(null)
  const log = useRef<HTMLDivElement>(null)
  const abort = useRef<AbortController | null>(null)
  const loaded = useRef(false)
  const counter = useRef(0)
  const nextId = () => `local-${++counter.current}`
  const page = pageLabel(pathname)

  const loadChats = async () => {
    const r = await api<{ chats: ChatSummary[] }>('/api/ai/chats')
    if (r.ok) setChats(r.data.chats)
  }

  const load = async () => {
    setPhase('loading')
    const r = await api<{ settings: unknown }>('/api/ai/settings')
    if (!r.ok) { setPhase(r.status === 503 ? 'unavailable' : 'error'); return }
    if (!r.data.settings) { setPhase('setup'); return }
    setPhase('ready')
    loadChats()
  }

  // Nothing is asked until the panel is first opened.
  useEffect(() => {
    if (open && !loaded.current) { loaded.current = true; load() }
  }, [open])

  useEffect(() => () => abort.current?.abort(), [])

  // The openers show a dot while an answer streams in a closed panel.
  useEffect(() => { setAssistantBusy(sending) }, [sending])
  useEffect(() => () => setAssistantBusy(false), [])

  useEffect(() => {
    if (!open) return
    const box = input.current
    ;(box && !box.disabled ? box : closeBtn.current)?.focus()
  }, [open, phase, view])

  // Also when the answer ends: the follow-up suggestions appear under it and shrink the conversation.
  useEffect(() => {
    if (log.current) log.current.scrollTop = log.current.scrollHeight
  }, [messages, sending])

  // The box grows with what is typed, up to six lines.
  useEffect(() => {
    const box = input.current
    if (box && box.scrollHeight) { box.style.height = 'auto'; box.style.height = `${Math.min(box.scrollHeight, 144)}px` }
  }, [text, phase, view])

  const update = (id: string, change: (m: Msg) => Msg) => setMessages(ms => ms.map(m => (m.id === id ? change(m) : m)))

  const reset = () => {
    abort.current?.abort()
    setChatId(null); setMessages([]); setNotice(null); setSending(false); setDone(false); setView('chat')
  }

  const openChat = async (id: string) => {
    abort.current?.abort()
    setNotice(null)
    const r = await api<{ chat: ChatSummary; messages: { id: string; role: 'user' | 'assistant'; text: string; proposals?: Proposal[]; noteProposals?: NoteProposal[]; data?: DataBlock[] }[] }>(`/api/ai/chats/${encodeURIComponent(id)}`)
    if (!r.ok) { setNotice({ text: r.status === 503 ? NOT_CONFIGURED : r.error }); return }
    setSending(false); setDone(false)
    setChatId(r.data.chat.id)
    setMessages(r.data.messages.map(m => ({ id: m.id, role: m.role, text: m.text, proposals: m.proposals, noteProposals: m.noteProposals, data: m.data })))
    setView('chat')
  }

  const removeChat = async (id: string) => {
    const r = await api<void>(`/api/ai/chats/${encodeURIComponent(id)}`, { method: 'DELETE' })
    if (!r.ok) { setNotice({ text: r.error }); return }
    setChats(cs => cs.filter(c => c.id !== id))
    if (id === chatId) reset(); else setNotice(null)
  }

  /** `override`: a suggestion's text or a retried question; the box keeps whatever the user was typing. `fresh`: a new chat, whatever this one is. */
  const send = async (override?: string, fresh = false) => {
    const message = (override ?? text).trim()
    if (!message || message.length > MAX_CHARS || sending) return
    const userId = nextId()
    const botId = nextId()
    const controller = new AbortController()
    abort.current = controller
    setNotice(null); setDone(false); setSending(true)
    if (override === undefined) setText('')
    setMessages(ms => [...ms, { id: userId, role: 'user', text: message }, { id: botId, role: 'assistant', text: '', at: Date.now() }])
    const fail = (error: string) => update(botId, m => ({ ...m, steps: finish(m.steps, Date.now()), error }))
    const settle = (m: Msg) => ({ ...m, steps: finish(m.steps, Date.now()) })

    try {
      const res = await fetch('/api/ai/chat', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ ...(chatId && !fresh && { chatId }), message, context: contextOf(pathname, chartSymbol) }),
        signal: controller.signal,
      })
      if (!res.ok) {
        const data = await res.json().catch(() => null)
        // The message never reached the model: take the bubbles back and return the text to the box.
        setMessages(ms => ms.filter(m => m.id !== userId && m.id !== botId))
        setText(message)
        setNotice({ text: typeof data?.error === 'string' ? data.error : 'No se pudo enviar el mensaje.', settings: res.status === 409 })
        return
      }
      const reader = res.body?.getReader()
      const parser = createSseParser()
      let finished = false
      while (reader) {
        const { done: end, value } = await reader.read()
        if (end) break
        for (const raw of parser.push(value)) {
          const event = raw as { type?: string; [k: string]: unknown }
          switch (event?.type) {
            case 'chat': setChatId(String(event.chatId)); break
            case 'text': update(botId, m => ({ ...settle(m), text: m.text + String(event.text ?? '') })); break
            case 'retract': update(botId, m => ({ ...settle(m), text: m.text.slice(0, m.stepAt ?? 0).trimEnd(), retracted: String(event.message ?? '') })); break
            case 'tool': update(botId, m => {
              const now = Date.now()
              return { ...m, steps: [...(finish(m.steps, now) ?? []), { name: String(event.name), label: toolStatus(String(event.name)), startedAt: now }], stepAt: m.text.length }
            }); break
            case 'alert_proposal':
              update(botId, m => ({ ...settle(m), proposals: [...(m.proposals ?? []), { proposalId: String(event.proposalId), alert: event.alert as Proposal['alert'], status: 'pending' }] }))
              break
            case 'note_proposal':
              update(botId, m => ({ ...settle(m), noteProposals: [...(m.noteProposals ?? []), { proposalId: String(event.proposalId), note: event.note as NoteProposal['note'], status: 'pending' }] }))
              break
            case 'data': {
              // SAFETY: the server's `data` event is `{ type: 'data' } & DataBlock` (src/lib/ai/chat.ts); the kind is checked next.
              const block = event as unknown as DataBlock
              if (block.kind !== 'quotes') break // the user's own data is never a card (S7): an old or stray block is ignored
              update(botId, m => {
                const steps = finish(m.steps, Date.now())
                const at = steps?.findLastIndex(s => s.name === 'get_quotes' && s.detail === undefined) ?? -1
                return { ...m, steps: steps?.map((s, i) => (i === at ? { ...s, detail: dataDetail(block) } : s)), data: [...(m.data ?? []), block] }
              })
              break
            }
            case 'done': finished = true; update(botId, settle); setDone(true); break
            case 'error': finished = true; fail(String(event.message ?? 'El asistente no pudo responder.')); break
          }
        }
      }
      if (!finished) fail(CUT)
    } catch (e) {
      if ((e as { name?: string })?.name === 'AbortError') {
        setMessages(ms => ms.filter(m => m.id !== botId || m.text || m.proposals?.length || m.noteProposals?.length || m.data?.length).map(m => (m.id === botId ? settle(m) : m)))
      } else fail(OFFLINE)
    } finally {
      if (abort.current === controller) { abort.current = null; setSending(false) }
      loadChats()
    }
  }

  // A question from "Preguntar a Warren" or "Preguntar más" (open-state.ts): sent in a new chat once the panel is ready. While it
  // loads it waits; while an answer streams it waits too and never aborts it; without a working assistant it is dropped.
  const asked = useAssistantQuestion()
  useEffect(() => {
    if (asked === null || phase === 'loading' || sending) return
    clearAssistantQuestion()
    if (phase !== 'ready') return
    reset()
    send(asked, true)
  }, [asked, phase, sending])

  /** Asks the same question again, in place of the failed attempt. */
  const retry = (botId: string) => {
    const at = messages.findIndex(m => m.id === botId)
    const question = messages[at - 1]
    if (!question || question.role !== 'user' || sending) return
    setMessages(ms => ms.filter(m => m.id !== botId && m.id !== question.id))
    send(question.text)
  }

  const onPanelKey = (e: React.KeyboardEvent) => {
    // Escape inside an open inline confirmation only backs out of it.
    if (e.key === 'Escape' && !(e.target as Element).closest('[data-confirm] [role="group"]')) onClose()
    // A sheet is modal: Tab cycles inside it.
    if (e.key === 'Tab' && sheet && panel.current) {
      const items = [...panel.current.querySelectorAll<HTMLElement>(FOCUSABLE)]
      if (!items.length) return
      const first = items[0]
      const last = items[items.length - 1]
      const active = document.activeElement
      if (!panel.current.contains(active)) { e.preventDefault(); first.focus() }
      else if (e.shiftKey && active === first) { e.preventDefault(); last.focus() }
      else if (!e.shiftKey && active === last) { e.preventDefault(); first.focus() }
    }
  }

  const iconBtn = iconButton
  const suggestions = suggestionsFor(pathname, chartSymbol)
  const last = messages.at(-1)
  const running = last?.steps?.find(s => s.ms === undefined)
  // The only live region: the status, not the streamed text (a screen reader would read every fragment).
  const status = sending ? (running?.label ?? (last?.text ? 'Respondiendo…' : 'Pensando…')) : done ? 'Respuesta lista.' : ''
  const waiting = sending && last?.role === 'assistant' && !last.text && !last.proposals?.length && !last.noteProposals?.length && !last.error && !last.retracted && !running
  const near = text.length >= COUNT_FROM

  const composer = (disabled = false) => (
    <div>
      <div className={cn('flex items-end gap-2 rounded-lg border py-2 pl-3 pr-2', disabled ? 'border-line bg-surface-2' : 'border-line-strong bg-surface focus-within:border-ring focus-within:shadow-[0_0_0_3px_color-mix(in_srgb,var(--ring)_28%,transparent)]')}>
        <textarea
          ref={input}
          aria-label="Mensaje para el asistente"
          aria-describedby={near ? 'assistant-count' : undefined}
          rows={1}
          maxLength={MAX_CHARS}
          disabled={disabled}
          value={text}
          placeholder={disabled ? 'Configurá el asistente para preguntar' : 'Preguntá sobre tu cartera…'}
          onChange={ev => setText(ev.target.value)}
          onKeyDown={ev => {
            if (ev.key === 'Enter' && !ev.shiftKey && !ev.nativeEvent.isComposing) { ev.preventDefault(); send() }
          }}
          className="max-h-36 min-h-9 min-w-0 flex-1 resize-none bg-transparent py-1.5 text-sm text-ink outline-none placeholder:text-ink-3 disabled:cursor-not-allowed disabled:text-ink-3"
        />
        {sending ? (
          <button type="button" className={cn(secondaryButton, 'px-3')} onClick={() => abort.current?.abort()}>
            <Square className="h-3.5 w-3.5" strokeWidth={1.5} aria-hidden="true" />Detener
          </button>
        ) : (
          <button type="button" aria-label="Enviar" onClick={() => { send(); input.current?.focus() }} disabled={disabled || !text.trim()} className="grid h-9 w-9 flex-none place-items-center rounded-md bg-primary text-primary-on hover:bg-primary-hover disabled:cursor-not-allowed disabled:opacity-50 max-[819px]:h-11 max-[819px]:w-11">
            <ArrowUp className="h-4 w-4" strokeWidth={1.5} aria-hidden="true" />
          </button>
        )}
      </div>
      {!disabled && (
        <div className="mt-1.5 flex flex-wrap justify-between gap-x-3 text-xs text-ink-3">
          <span className="max-[819px]:hidden">Enter envía · Shift+Enter nueva línea</span>
          {near && <span id="assistant-count" className="tabular-nums">{text.length}/{MAX_CHARS}</span>}
          <span className="ml-auto text-right">Respuestas de IA: verificá los datos clave</span>
        </div>
      )}
    </div>
  )

  const botMessage = (m: Msg) => {
    const p = parts(m)
    const isLast = m.id === last?.id
    return (
      <div key={m.id} data-role="assistant" className="grid min-w-0 gap-2">
        <header className="flex items-center gap-2 text-xs text-ink-3">
          <Mark /><b className="text-[13px] font-semibold text-ink">Warren</b>{m.at !== undefined && <span>{clock(m.at)}</span>}
        </header>
        {m.steps && m.steps.length > 0 && <ToolSteps steps={m.steps} />}
        {waiting && isLast && <div data-waiting aria-hidden="true" className="text-[13px] text-ink-3">{m.steps?.length ? 'Armando la respuesta…' : 'Pensando…'}</div>}
        {p.prose.trim() && <RichText text={p.prose} />}
        {p.refusal && <Notice kind="refusal">{REFUSAL}</Notice>}
        {p.retract !== undefined && <Notice kind="retract" title="Respuesta retirada">{p.retract}</Notice>}
        {m.proposals?.map(pr => <AlertProposalCard key={pr.proposalId} chatId={chatId ?? ''} proposal={pr} />)}
        {m.noteProposals?.map(np => <NoteProposalCard key={np.proposalId} chatId={chatId ?? ''} proposal={np} />)}
        {m.data && m.data.length > 0 && <Sources blocks={m.data} />}
        {m.error && <Notice kind="error" title="No se pudo responder" onRetry={isLast && !sending ? () => retry(m.id) : undefined}>{m.error}</Notice>}
        {p.advice && <AdviceNote>{ADVICE_NOTICE}</AdviceNote>}
      </div>
    )
  }

  const heroChats = chats.slice(0, 3)

  return (
    <>
      {sheet && open && <div data-scrim aria-hidden="true" onClick={onClose} className="fixed inset-0 z-[24] bg-black/30" />}
      <aside
        ref={panel}
        id="assistant-panel"
        aria-label="Asistente IA"
        role={sheet ? 'dialog' : undefined}
        aria-modal={sheet || undefined}
        hidden={!open}
        onKeyDown={onPanelKey}
        className={cn(
          'z-[25] border-l border-line bg-surface text-ink',
          'min-[1200px]:sticky min-[1200px]:top-0 min-[1200px]:col-start-3 min-[1200px]:row-start-1 min-[1200px]:h-dvh min-[1200px]:w-[440px]',
          'max-[1199px]:fixed max-[1199px]:inset-y-0 max-[1199px]:right-0 max-[1199px]:w-[min(440px,100vw)] max-[1199px]:shadow-toast',
          'max-[819px]:inset-x-0 max-[819px]:bottom-0 max-[819px]:top-14 max-[819px]:w-full max-[819px]:rounded-t-lg max-[819px]:border-l-0 max-[819px]:border-t',
        )}
      >
        <div className="flex h-full min-h-0 flex-col">
          <div aria-hidden="true" className="mx-auto mt-2 h-1 w-9 flex-none rounded-sm bg-line-strong min-[820px]:hidden" />
          <header className="flex h-[52px] flex-none items-center gap-1 border-b border-line pl-4 pr-2">
            <Mark />
            <h2 className="mr-auto pl-1 text-base font-semibold">Asistente</h2>
            {phase === 'ready' && (
              <>
                <button type="button" aria-label="Chats" aria-pressed={view === 'list'} className={iconBtn} onClick={() => setView(v => (v === 'list' ? 'chat' : 'list'))}>
                  <History className="h-4 w-4" strokeWidth={1.5} aria-hidden="true" />
                </button>
                <button type="button" aria-label="Nuevo chat" className={iconBtn} onClick={reset}>
                  <Plus className="h-4 w-4" strokeWidth={1.5} aria-hidden="true" />
                </button>
              </>
            )}
            <button ref={closeBtn} type="button" aria-label="Cerrar asistente" className={iconBtn} onClick={onClose}>
              <X className="h-4 w-4" strokeWidth={1.5} aria-hidden="true" />
            </button>
          </header>
          {phase === 'ready' && (
            <div data-context className="flex flex-none items-center gap-1.5 border-b border-line bg-canvas px-4 py-1.5 text-xs text-ink-3">
              <Eye className="h-3.5 w-3.5 flex-none" strokeWidth={1.5} aria-hidden="true" />
              {`Viendo ${page.text} · USD CCL`}
            </div>
          )}

          {phase === 'loading' && <div className="p-4"><SkeletonRows label="Cargando el asistente" rows={2} /></div>}
          {phase === 'unavailable' && <div className="p-4"><ErrorNotice>{NOT_CONFIGURED}</ErrorNotice></div>}
          {phase === 'error' && <div className="p-4"><ErrorNotice onRetry={load}>No se pudo cargar el asistente.</ErrorNotice></div>}
          {phase === 'setup' && (
            <>
              <div className="grid min-h-0 flex-1 grid-cols-[minmax(0,1fr)] content-start justify-items-start gap-2 overflow-y-auto p-4 pt-6 text-sm">
                <span className="grid h-10 w-10 place-items-center rounded-full bg-accent-soft text-accent-ink">
                  <KeyRound className="h-5 w-5" strokeWidth={1.5} aria-hidden="true" />
                </span>
                <h3 className="text-base font-semibold">Falta conectar un proveedor de IA</h3>
                <p className="text-ink-2">Elegí Claude u OpenCode Go y pegá tu clave de API: son 3 pasos y lleva menos de un minuto.</p>
                <Link href="/asistente" className={cn(primaryButton, 'mt-1 min-h-10 px-4')}>Configurar el asistente</Link>
                <p className="mt-1 flex items-start gap-1.5 text-[13px] text-ink-3">
                  <ShieldCheck className="mt-0.5 h-4 w-4 flex-none" strokeWidth={1.5} aria-hidden="true" />
                  <span>Se guarda cifrada y nunca vuelve al navegador.</span>
                </p>
              </div>
              <div className="grid flex-none gap-2.5 border-t border-line bg-canvas px-4 pb-3 pt-2.5">
                <p className="text-xs text-ink-3">Escribir está deshabilitado hasta configurar el asistente.</p>
                {composer(true)}
              </div>
            </>
          )}

          {phase === 'ready' && view === 'list' && (
            <div className="min-h-0 flex-1 overflow-y-auto p-3">
              {notice && <div className="mb-3"><ErrorNotice>{notice.text}</ErrorNotice></div>}
              {chats.length === 0 && <p className="p-2 text-sm text-ink-2">Todavía no tenés chats guardados.</p>}
              <ul>
                {chats.map(c => (
                  <li key={c.id} data-chat={c.id} className="flex items-center gap-1 border-b border-line last:border-b-0">
                    <button type="button" onClick={() => openChat(c.id)} className="min-w-0 flex-1 truncate rounded-md px-2 py-3 text-left text-sm hover:bg-hover">{c.title}</button>
                    <span className="text-xs text-ink-3">{when(c.updatedAt)}</span>
                    <span data-confirm>
                      <InlineConfirm question="¿Borrar el chat?" confirmLabel="Sí, borrar" onConfirm={() => removeChat(c.id)} triggerLabel={`Borrar chat ${c.title}`} triggerClassName={iconBtn} className="px-1">
                        <Trash2 className="h-4 w-4" strokeWidth={1.5} aria-hidden="true" />
                      </InlineConfirm>
                    </span>
                  </li>
                ))}
              </ul>
            </div>
          )}

          {phase === 'ready' && view === 'chat' && (
            <>
              <div ref={log} role="log" aria-label="Conversación" aria-live="off" className="min-h-0 flex-1 overflow-y-auto p-4 text-sm">
                <div role="status" aria-live="polite" className="sr-only">{status}</div>
                {messages.length === 0 && (
                  <div className="grid grid-cols-[minmax(0,1fr)] justify-items-start gap-2">
                    <Mark size="lg" />
                    <h3 className="text-base font-semibold">Preguntale a Warren</h3>
                    <p className="text-ink-2">Leo tu cartera y las cotizaciones. Solo lectura: no opero por vos, y las alertas se crean cuando vos confirmás.</p>
                    <h3 className={cn(sectionLabel, 'mt-3')}>{page.known ? `Para esta página · ${page.text}` : 'Para esta página'}</h3>
                    <Chips items={suggestions} onPick={send} column />
                    {heroChats.length > 0 && (
                      <>
                        <h3 className={cn(sectionLabel, 'mt-3')}>Chats anteriores</h3>
                        <div className="grid w-full grid-cols-[minmax(0,1fr)] gap-0.5">
                          {heroChats.map(c => (
                            <button key={c.id} type="button" aria-label={c.title} onClick={() => openChat(c.id)} className="-mx-2 flex min-h-9 items-center justify-between gap-2 rounded-md px-2 text-left text-ink hover:bg-hover max-[819px]:min-h-11">
                              <span className="min-w-0 truncate">{c.title}</span>
                              <small className="flex-none text-xs text-ink-3">{when(c.updatedAt)}</small>
                            </button>
                          ))}
                        </div>
                      </>
                    )}
                  </div>
                )}
                <div className="grid grid-cols-[minmax(0,1fr)] gap-4">
                  {messages.map(m => m.role === 'user' ? (
                    <div key={m.id} data-role="user" className="grid justify-items-end">
                      <p className="max-w-[88%] whitespace-pre-wrap break-words rounded-lg rounded-br-sm border border-line bg-surface-2 px-3 py-2 text-ink">{m.text}</p>
                    </div>
                  ) : botMessage(m))}
                </div>
              </div>

              <div className="grid flex-none grid-cols-[minmax(0,1fr)] gap-2.5 border-t border-line bg-canvas px-4 pb-[calc(0.75rem+env(safe-area-inset-bottom))] pt-2.5">
                {notice && (
                  <div role="alert" className="flex flex-wrap items-center gap-x-3 rounded-md bg-danger-soft px-3 py-2 text-[13px] text-danger">
                    <span>{notice.text}</span>
                    {notice.settings && <Link href="/asistente" className={textLink}>Configurar el asistente</Link>}
                  </div>
                )}
                {messages.length > 0 && !sending && (
                  <div>
                    <div className="mb-1.5 text-xs text-ink-3">Para esta página</div>
                    <Chips items={suggestions} onPick={send} />
                  </div>
                )}
                {composer()}
              </div>
            </>
          )}
        </div>
      </aside>
    </>
  )
}
