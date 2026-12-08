// GET / DELETE /api/ai/chats/[id] (odd/tasks/ai-assistant.md S6): reopen a saved chat, delete it with its messages.
// Session client only, so RLS applies; another user's chat is simply not found.
import { NextResponse } from 'next/server'
import { isAuthFailure } from '@/lib/api-auth'
import { serverError } from '@/lib/api/errors'
import { toDataBlock, type DataBlock } from '@/lib/ai/data-block'
import { CHAT_NOT_FOUND, isUuid, jsonError, signedIn } from '../shared'

export const dynamic = 'force-dynamic'
export const runtime = 'nodejs'

const TAG = 'API /ai/chats/[id]'

interface Proposal {
  proposalId: string
  alert: unknown
  status: 'pending' | 'created' | 'cancelled'
}
/** A note about the user the model proposed for their profile (S18): the same statuses as an alert proposal. */
interface NoteProposal {
  proposalId: string
  note: unknown
  status: Proposal['status']
}
interface View {
  id: string
  role: 'user' | 'assistant'
  text: string
  proposals?: Proposal[]
  noteProposals?: NoteProposal[]
  /** The external data (quotes) the message read, with its source, as the stream's `data` events carried them. */
  data?: DataBlock[]
}
type Stored = { id: string; role: string; content: unknown }

const obj = (v: unknown): Record<string, unknown> => (v && typeof v === 'object' ? (v as Record<string, unknown>) : {})
const text = (v: unknown) => (typeof v === 'string' ? v : '')
const STATUSES = ['pending', 'created', 'cancelled']

/**
 * Stored rows (oldest first) as the messages the panel shows. A tool row only matters as a proposal (an alert, or a note for the profile) or as a data
 * block (get_quotes: external data; the user's own data is never a card): it is folded into the assistant message whose toolCalls hold its call id.
 * An assistant turn that only called other read tools (no text, no proposal, no data) is dropped: it would be an empty bubble.
 */
function fold(rows: Stored[]): View[] {
  const out: View[] = []
  const owner = new Map<string, View>() // tool call id -> the latest assistant message that made the call (providers may repeat ids across turns)
  for (const { id, role, content } of rows) {
    const c = obj(content)
    if (role === 'user') out.push({ id, role, text: text(c.text) })
    else if (role === 'assistant') {
      const view: View = { id, role, text: text(c.text) }
      for (const call of Array.isArray(c.toolCalls) ? c.toolCalls : []) if (typeof obj(call).id === 'string') owner.set(obj(call).id as string, view)
      out.push(view)
    } else if (role === 'tool') {
      const status = obj(c.proposal).status
      const view = typeof c.toolCallId === 'string' ? owner.get(c.toolCallId) : undefined
      const block = view && typeof c.name === 'string' ? toDataBlock(c.name, c.result) : null
      if (view && block) (view.data ??= []).push(block)
      if (view && typeof status === 'string' && STATUSES.includes(status)) {
        if (c.name === 'propose_profile_note') (view.noteProposals ??= []).push({ proposalId: id, note: obj(c.result).note, status: status as Proposal['status'] })
        else (view.proposals ??= []).push({ proposalId: id, alert: obj(c.result).alert, status: status as Proposal['status'] })
      }
    }
  }
  return out.filter(m => m.text || m.proposals || m.noteProposals || m.data)
}

export async function GET(_req: Request, { params }: { params: { id: string } }) {
  const auth = await signedIn()
  if (isAuthFailure(auth)) return auth.error
  if (!isUuid(params.id)) return jsonError(CHAT_NOT_FOUND, 404)
  const userId = auth.user.id

  const { data: chat, error } = await auth.supabase.from('ai_chats').select('id, title, updated_at').eq('id', params.id).eq('user_id', userId).maybeSingle()
  if (error) return serverError(TAG, error)
  if (!chat) return jsonError(CHAT_NOT_FOUND, 404)

  // ponytail: no paging; PostgREST caps a response at its max-rows (1000 by default). Page when chats get that long.
  const { data: rows, error: rowsError } = await auth.supabase
    .from('ai_messages')
    .select('id, role, content')
    .eq('chat_id', params.id)
    .eq('user_id', userId)
    .order('created_at', { ascending: true })
  if (rowsError) return serverError(TAG, rowsError)
  return NextResponse.json({ chat: { id: chat.id, title: chat.title, updatedAt: chat.updated_at }, messages: fold((rows ?? []) as Stored[]) })
}

export async function DELETE(_req: Request, { params }: { params: { id: string } }) {
  const auth = await signedIn()
  if (isAuthFailure(auth)) return auth.error
  if (!isUuid(params.id)) return jsonError(CHAT_NOT_FOUND, 404)

  // RLS hides another user's chat, so zero deleted rows is "not found" either way. The messages go with it (on delete cascade).
  const { data, error } = await auth.supabase.from('ai_chats').delete().eq('id', params.id).eq('user_id', auth.user.id).select('id')
  if (error) return serverError(TAG, error)
  if (!data?.length) return jsonError(CHAT_NOT_FOUND, 404)
  return new NextResponse(null, { status: 204 })
}
