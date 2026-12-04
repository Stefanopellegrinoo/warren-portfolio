'use client'

import Link from 'next/link'
import { useEffect, useRef, useState } from 'react'
import { History, Plus, SendHorizontal, Sparkles, Square, Trash2, X } from 'lucide-react'
import { api } from '@/components/ons/portfolios/api'
import { ErrorNotice, field, iconButton, primaryButton, secondaryButton, SkeletonRows, textLink } from '@/components/strategies/ui'
import { InlineConfirm } from '@/components/ui/InlineConfirm'
import { cn } from '@/lib/utils'
import { useChartStore } from '@/lib/store/chart-store'
import AlertProposalCard, { type Proposal } from './AlertProposalCard'
import { createSseParser } from './sse'

// odd/tasks/ai-assistant.md S3, S5, S6: the assistant as a right-hand overlay on every page of the shell.
// The server contract (T3/T4) is in that file: SSE events chat / text / tool / alert_proposal / retract / done / error.

const MAX_CHARS = 4000
const NOT_CONFIGURED = 'El asistente no está configurado en este servidor.'
const OFFLINE = 'No se pudo conectar. Revisá tu conexión y reintentá.'
const CUT = 'La respuesta se cortó. Probá de nuevo.'

interface ChatSummary { id: string; title: string; updatedAt: string }
/** `stepAt`: where in `text` the step now streaming starts (the last tool event); a retract replaces only from there, as the server keeps earlier steps. */
interface Msg { id: string; role: 'user' | 'assistant'; text: string; proposals?: Proposal[]; tool?: string | null; error?: string | null; stepAt?: number }
interface Notice { text: string; settings?: boolean }
type Phase = 'loading' | 'unavailable' | 'error' | 'setup' | 'ready'

const TOOL_STATUS: Record<string, string> = {
  get_portfolio: 'Consultando tu cartera…',
  get_quotes: 'Consultando cotizaciones…',
  get_transactions: 'Revisando tus operaciones…',
  get_closed_trades: 'Revisando tus operaciones cerradas…',
  get_price_alerts: 'Revisando tus alertas…',
  propose_price_alert: 'Armando una alerta…',
}
const toolStatus = (name: string) => TOOL_STATUS[name] ?? 'Consultando tus datos…'

/** What the page tells the model: the path, the asset page's ticker and (on Gráficos) the chart's symbol. */
function contextOf(pathname: string, chartSymbol: string) {
  const asset = pathname.match(/^\/activo\/([^/?#]+)/)
  let ticker: string | undefined
  if (asset) { try { ticker = decodeURIComponent(asset[1]) } catch { ticker = asset[1] } }
  return {
    path: pathname,
    ...(ticker && { ticker }),
    ...(pathname.startsWith('/trading') && chartSymbol && { chartSymbol }),
  }
}

const when = (iso: string) => new Date(iso).toLocaleDateString('es-AR', { day: '2-digit', month: '2-digit' })

export default function AssistantPanel({ open, onClose, pathname }: { open: boolean; onClose: () => void; pathname: string }) {
  const chartSymbol = useChartStore(s => s.symbol)
  const [phase, setPhase] = useState<Phase>('loading')
  const [chats, setChats] = useState<ChatSummary[]>([])
  const [view, setView] = useState<'chat' | 'list'>('chat')
  const [chatId, setChatId] = useState<string | null>(null)
  const [messages, setMessages] = useState<Msg[]>([])
  const [text, setText] = useState('')
  const [sending, setSending] = useState(false)
  const [notice, setNotice] = useState<Notice | null>(null)
  const input = useRef<HTMLTextAreaElement>(null)
  const closeBtn = useRef<HTMLButtonElement>(null)
  const log = useRef<HTMLDivElement>(null)
  const abort = useRef<AbortController | null>(null)
  const loaded = useRef(false)
  const counter = useRef(0)
  const nextId = () => `local-${++counter.current}`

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

  useEffect(() => {
    if (open) (input.current ?? closeBtn.current)?.focus()
  }, [open, phase, view])

  useEffect(() => {
    if (log.current) log.current.scrollTop = log.current.scrollHeight
  }, [messages])

  const update = (id: string, change: (m: Msg) => Msg) => setMessages(ms => ms.map(m => (m.id === id ? change(m) : m)))

  const reset = () => {
    abort.current?.abort()
    setChatId(null); setMessages([]); setNotice(null); setSending(false); setView('chat')
  }

  const openChat = async (id: string) => {
    abort.current?.abort()
    setNotice(null)
    const r = await api<{ chat: ChatSummary; messages: { id: string; role: 'user' | 'assistant'; text: string; proposals?: Proposal[] }[] }>(`/api/ai/chats/${encodeURIComponent(id)}`)
    if (!r.ok) { setNotice({ text: r.status === 503 ? NOT_CONFIGURED : r.error }); return }
    setSending(false)
    setChatId(r.data.chat.id)
    setMessages(r.data.messages.map(m => ({ id: m.id, role: m.role, text: m.text, proposals: m.proposals })))
    setView('chat')
  }

  const removeChat = async (id: string) => {
    const r = await api<void>(`/api/ai/chats/${encodeURIComponent(id)}`, { method: 'DELETE' })
    if (!r.ok) { setNotice({ text: r.error }); return }
    setChats(cs => cs.filter(c => c.id !== id))
    if (id === chatId) reset(); else setNotice(null)
  }

  const send = async () => {
    const message = text.trim()
    if (!message || message.length > MAX_CHARS || sending) return
    const userId = nextId()
    const botId = nextId()
    const controller = new AbortController()
    abort.current = controller
    setNotice(null); setText(''); setSending(true)
    setMessages(ms => [...ms, { id: userId, role: 'user', text: message }, { id: botId, role: 'assistant', text: '' }])
    const fail = (error: string) => update(botId, m => ({ ...m, tool: null, error }))

    try {
      const res = await fetch('/api/ai/chat', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ ...(chatId && { chatId }), message, context: contextOf(pathname, chartSymbol) }),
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
        const { done, value } = await reader.read()
        if (done) break
        for (const raw of parser.push(value)) {
          const event = raw as { type?: string; [k: string]: unknown }
          switch (event?.type) {
            case 'chat': setChatId(String(event.chatId)); break
            case 'text': update(botId, m => ({ ...m, tool: null, text: m.text + String(event.text ?? '') })); break
            case 'retract': update(botId, m => {
              const kept = m.text.slice(0, m.stepAt ?? 0).trimEnd()
              return { ...m, tool: null, text: (kept ? `${kept}\n\n` : '') + String(event.message ?? '') }
            }); break
            case 'tool': update(botId, m => ({ ...m, tool: toolStatus(String(event.name)), stepAt: m.text.length })); break
            case 'alert_proposal':
              update(botId, m => ({ ...m, tool: null, proposals: [...(m.proposals ?? []), { proposalId: String(event.proposalId), alert: event.alert as Proposal['alert'], status: 'pending' }] }))
              break
            case 'done': finished = true; update(botId, m => ({ ...m, tool: null })); break
            case 'error': finished = true; fail(String(event.message ?? 'El asistente no pudo responder.')); break
          }
        }
      }
      if (!finished) fail(CUT)
    } catch (e) {
      if ((e as { name?: string })?.name === 'AbortError') {
        setMessages(ms => ms.filter(m => m.id !== botId || m.text || m.proposals?.length).map(m => (m.id === botId ? { ...m, tool: null } : m)))
      } else fail(OFFLINE)
    } finally {
      if (abort.current === controller) { abort.current = null; setSending(false) }
      loadChats()
    }
  }

  const onPanelKey = (e: React.KeyboardEvent) => {
    // Escape inside an open inline confirmation only backs out of it.
    if (e.key === 'Escape' && !(e.target as Element).closest('[data-confirm] [role="group"]')) onClose()
  }

  const iconBtn = cn(iconButton, 'focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring')

  return (
    <aside
      id="assistant-panel"
      aria-label="Asistente IA"
      hidden={!open}
      onKeyDown={onPanelKey}
      className="fixed right-0 top-0 z-[25] h-dvh w-[420px] max-w-full border-l border-line bg-surface text-ink shadow-pop max-[819px]:w-full"
    >
      <div className="flex h-full min-h-0 flex-col">
        <header className="flex items-center gap-1 border-b border-line px-3 py-2">
          <Sparkles className="ml-1 h-4 w-4 flex-none text-ink-2" strokeWidth={1.5} aria-hidden="true" />
          <h2 className="mr-auto pl-1 text-sm font-semibold">Asistente IA</h2>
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

        {phase === 'loading' && <div className="p-4"><SkeletonRows label="Cargando el asistente" rows={2} /></div>}
        {phase === 'unavailable' && <div className="p-4"><ErrorNotice>{NOT_CONFIGURED}</ErrorNotice></div>}
        {phase === 'error' && <div className="p-4"><ErrorNotice onRetry={load}>No se pudo cargar el asistente.</ErrorNotice></div>}
        {phase === 'setup' && (
          <div className="grid content-start gap-3 p-4 text-sm">
            <p className="font-medium">Todavía no configuraste tu asistente.</p>
            <p className="text-ink-2">Elegí un proveedor y un modelo y guardá tu API key para chatear sobre tu cartera y armar alertas.</p>
            <div><Link href="/asistente" className={primaryButton}>Configurar el asistente</Link></div>
          </div>
        )}

        {phase === 'ready' && view === 'list' && (
          <div className="min-h-0 flex-1 overflow-y-auto p-3">
            {notice && <div className="mb-3"><ErrorNotice>{notice.text}</ErrorNotice></div>}
            {chats.length === 0 && <p className="p-2 text-sm text-ink-2">Todavía no tenés chats guardados.</p>}
            <ul>
              {chats.map(c => (
                <li key={c.id} data-chat={c.id} className="flex items-center gap-1 border-b border-line last:border-b-0">
                  <button type="button" onClick={() => openChat(c.id)} className="min-w-0 flex-1 truncate rounded-md px-2 py-3 text-left text-sm hover:bg-hover focus-visible:outline focus-visible:outline-2 focus-visible:outline-ring">{c.title}</button>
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
            <div ref={log} role="log" aria-label="Conversación" aria-live="polite" className="min-h-0 flex-1 overflow-y-auto px-3 py-4">
              {messages.length === 0 && (
                <p className="text-sm text-ink-2">
                  Preguntame por tu cartera, tus operaciones o tus alertas. Si me pedís una alerta, la armo y se crea solo cuando la confirmás. Por ejemplo: «Avisame si GGAL cae 5%».
                </p>
              )}
              <div className="grid gap-4">
                {messages.map(m => (
                  <div key={m.id} data-role={m.role} className={cn('grid gap-2', m.role === 'user' && 'justify-items-end')}>
                    {(m.text || m.role === 'user') && (
                      <p className={cn('max-w-[92%] whitespace-pre-wrap break-words rounded-lg px-3 py-2 text-sm', m.role === 'user' ? 'bg-surface-2' : 'border border-line')}>{m.text}</p>
                    )}
                    {m.proposals?.map(p => <AlertProposalCard key={p.proposalId} chatId={chatId ?? ''} proposal={p} />)}
                    {m.tool && <p className="text-[13px] italic text-ink-3">{m.tool}</p>}
                    {m.role === 'assistant' && sending && messages.at(-1)?.id === m.id && !m.text && !m.tool && !m.proposals?.length && !m.error && (
                      <p className="text-[13px] italic text-ink-3">Pensando…</p>
                    )}
                    {m.error && <p role="alert" className="rounded-md bg-danger-soft px-3 py-2 text-[13px] text-danger">{m.error}</p>}
                  </div>
                ))}
              </div>
            </div>

            <div className="border-t border-line p-3">
              {notice && (
                <div role="alert" className="mb-2 flex flex-wrap items-center gap-x-3 rounded-md bg-danger-soft px-3 py-2 text-[13px] text-danger">
                  <span>{notice.text}</span>
                  {notice.settings && <Link href="/asistente" className={textLink}>Configurar el asistente</Link>}
                </div>
              )}
              <textarea
                ref={input}
                aria-label="Mensaje para el asistente"
                aria-describedby="assistant-count"
                rows={2}
                maxLength={MAX_CHARS}
                value={text}
                placeholder="Escribí tu pregunta"
                onChange={e => setText(e.target.value)}
                onKeyDown={e => {
                  if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing) { e.preventDefault(); send() }
                }}
                className={cn(field, 'resize-none py-2')}
              />
              <div className="mt-2 flex items-center justify-between gap-2">
                <span id="assistant-count" className="text-xs tabular-nums text-ink-3">{text.length}/{MAX_CHARS}</span>
                {sending ? (
                  <button type="button" className={secondaryButton} onClick={() => abort.current?.abort()}>
                    <Square className="h-3.5 w-3.5" strokeWidth={1.5} aria-hidden="true" />Detener
                  </button>
                ) : (
                  <button type="button" className={primaryButton} onClick={send} disabled={!text.trim()}>
                    <SendHorizontal className="h-4 w-4" strokeWidth={1.5} aria-hidden="true" />Enviar
                  </button>
                )}
              </div>
            </div>
          </>
        )}
      </div>
    </aside>
  )
}
