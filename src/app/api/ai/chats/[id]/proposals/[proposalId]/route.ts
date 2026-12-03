// PATCH /api/ai/chats/[id]/proposals/[proposalId] (odd/tasks/ai-assistant.md S5, S6): records that the user created
// or cancelled an alert proposal. ai_messages has no UPDATE policy for `authenticated` (migration 057: messages are
// not editable), so: the session client finds the row (RLS = ownership proof), then the service client replaces its
// content, scoped by id, chat and user and only while the proposal is still pending (so two clicks cannot both win).
import { NextRequest, NextResponse } from 'next/server'
import { z } from 'zod'
import { isAuthFailure } from '@/lib/api-auth'
import { createServiceClient } from '@/lib/supabase-server'
import { serverError } from '@/lib/api/errors'
import { isUuid, jsonError, signedIn } from '../../../shared'

export const dynamic = 'force-dynamic'
export const runtime = 'nodejs'

const TAG = 'API /ai/chats/[id]/proposals'
const NOT_FOUND = 'No encontramos esa propuesta.'
const RESOLVED = 'Esa propuesta ya se resolvió.'
const STATUS_ERROR = 'El estado debe ser "created" o "cancelled".'
const bodySchema = z.object({ status: z.enum(['created', 'cancelled']) })

export async function PATCH(req: NextRequest, { params }: { params: { id: string; proposalId: string } }) {
  const auth = await signedIn()
  if (isAuthFailure(auth)) return auth.error
  const userId = auth.user.id

  let raw: unknown
  try {
    raw = await req.json()
  } catch {
    return jsonError(STATUS_ERROR, 400)
  }
  const parsed = bodySchema.safeParse(raw)
  if (!parsed.success) return jsonError(STATUS_ERROR, 400)
  if (!isUuid(params.id)) return jsonError(NOT_FOUND, 404)

  const { data: row, error } = await auth.supabase
    .from('ai_messages')
    .select('id, content')
    .eq('chat_id', params.id)
    .eq('user_id', userId)
    .eq('role', 'tool')
    .eq('content->>toolCallId', params.proposalId)
    .maybeSingle()
  if (error) return serverError(TAG, error)
  const content = row && typeof row.content === 'object' && row.content ? (row.content as Record<string, unknown>) : null
  const proposal = content?.proposal as { status?: unknown } | undefined
  if (!row || !content || !proposal) return jsonError(NOT_FOUND, 404)
  if (proposal.status !== 'pending') return jsonError(RESOLVED, 409)

  const { data: updated, error: writeError } = await createServiceClient()
    .from('ai_messages')
    .update({ content: { ...content, proposal: { ...proposal, status: parsed.data.status } } })
    .eq('id', row.id)
    .eq('chat_id', params.id)
    .eq('user_id', userId)
    .eq('content->proposal->>status', 'pending')
    .select('id')
  if (writeError) return serverError(TAG, writeError)
  if (!updated?.length) return jsonError(RESOLVED, 409) // resolved by another request since the read
  return new NextResponse(null, { status: 204 })
}
