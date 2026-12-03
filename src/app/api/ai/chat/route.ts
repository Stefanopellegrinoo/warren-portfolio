// POST /api/ai/chat (odd/tasks/ai-assistant.md S3–S6, "T3/T4 contract"): validates, checks the chat is the
// caller's, then streams the assistant's answer as server-sent events. The orchestration is src/lib/ai/chat.ts.
import { NextRequest, NextResponse } from 'next/server'
import { z } from 'zod'
import { requireUser, isAuthFailure } from '@/lib/api-auth'
import { rateLimit, tooManyRequests } from '@/lib/rate-limit'
import { serverError, GENERIC_ERROR } from '@/lib/api/errors'
import { aiConfigured } from '@/lib/ai/crypto'
import { loadSettings, streamAssistant } from '@/lib/ai/chat'
import { isUuid } from '../chats/shared'

export const dynamic = 'force-dynamic'
export const runtime = 'nodejs'

const TAG = 'API /ai/chat'
const MAX_BODY_BYTES = 16 * 1024
const LIMIT = 20
const WINDOW_SEC = 60

const NOT_CONFIGURED = 'El asistente no está configurado.'
const MESSAGE_ERROR = 'El mensaje debe tener entre 1 y 4000 caracteres.'
const CHAT_NOT_FOUND = 'No encontramos ese chat.'
const NOT_SET_UP = 'Configurá tu proveedor y API key.'

// Every malformed body answers the message rule: there is one field the user can fix. chatId is checked apart (404).
const bodySchema = z.object({
  chatId: z.unknown().optional(),
  message: z.string().trim().min(1).max(4000),
  context: z
    .object({ path: z.string().max(500), ticker: z.string().max(100).optional(), chartSymbol: z.string().max(100).optional() })
    .nullish(),
})

const error = (message: string, status: number) => NextResponse.json({ error: message }, { status })
const frame = (event: unknown) => new TextEncoder().encode(`data: ${JSON.stringify(event)}\n\n`)

export async function POST(req: NextRequest) {
  const auth = await requireUser()
  if (isAuthFailure(auth)) return auth.error
  if (!aiConfigured()) return error(NOT_CONFIGURED, 503)
  const userId = auth.user.id
  if (!(await rateLimit(`rl:ai-chat:${userId}`, LIMIT, WINDOW_SEC))) return tooManyRequests(WINDOW_SEC)

  if (Number(req.headers.get('content-length') ?? 0) > MAX_BODY_BYTES) return error(MESSAGE_ERROR, 400)
  const text = await req.text()
  if (new TextEncoder().encode(text).length > MAX_BODY_BYTES) return error(MESSAGE_ERROR, 400)
  let raw: unknown
  try {
    raw = JSON.parse(text)
  } catch {
    return error(MESSAGE_ERROR, 400)
  }
  const parsed = bodySchema.safeParse(raw)
  if (!parsed.success) return error(MESSAGE_ERROR, 400)
  const { chatId, message, context } = parsed.data

  let chat: { id: string; title: string } | null = null
  if (chatId !== undefined && chatId !== null) {
    if (!isUuid(chatId)) return error(CHAT_NOT_FOUND, 404)
    // The session client under RLS; the explicit filter says it out loud. Another user's chat is simply not found.
    const { data, error: dbError } = await auth.supabase.from('ai_chats').select('id, title').eq('id', chatId).eq('user_id', userId).maybeSingle()
    if (dbError) return serverError(TAG, dbError)
    if (!data) return error(CHAT_NOT_FOUND, 404)
    chat = { id: data.id, title: data.title }
  }

  let settings
  try {
    settings = await loadSettings(userId)
  } catch (err) {
    return serverError(TAG, err)
  }
  if (!settings) return error(NOT_SET_UP, 409)

  // One signal for the provider call: the request's (client gone) or the stream's cancel().
  const abort = new AbortController()
  if (req.signal.aborted) abort.abort()
  else req.signal.addEventListener('abort', () => abort.abort(), { once: true })

  const events = streamAssistant({ supabase: auth.supabase, userId, chat, message, context: context ?? undefined, settings, signal: abort.signal })
  let open = true
  const body = new ReadableStream<Uint8Array>({
    async start(controller) {
      try {
        // After a disconnect the loop still runs to save what it has; there is just nobody to send to.
        for await (const event of events) if (open) controller.enqueue(frame(event))
      } catch {
        // Not the error itself: it could echo the provider request.
        console.error(`[${TAG}] unexpected failure while streaming`)
        if (open) controller.enqueue(frame({ type: 'error', message: GENERIC_ERROR }))
      }
      if (open) controller.close()
    },
    cancel() {
      open = false
      abort.abort()
    },
  })
  return new Response(body, {
    headers: { 'Content-Type': 'text/event-stream; charset=utf-8', 'Cache-Control': 'no-cache, no-transform', 'X-Accel-Buffering': 'no' },
  })
}
