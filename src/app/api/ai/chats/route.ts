// GET /api/ai/chats (odd/tasks/ai-assistant.md S6): the caller's saved chats, newest first, at most 50.
// Read with the session client: RLS is the barrier, the user_id filter says it out loud.
import { NextResponse } from 'next/server'
import { isAuthFailure } from '@/lib/api-auth'
import { serverError } from '@/lib/api/errors'
import { signedIn } from './shared'

export const dynamic = 'force-dynamic'
export const runtime = 'nodejs'

const MAX_CHATS = 50

export async function GET() {
  const auth = await signedIn()
  if (isAuthFailure(auth)) return auth.error

  const { data, error } = await auth.supabase
    .from('ai_chats')
    .select('id, title, updated_at')
    .eq('user_id', auth.user.id)
    .order('updated_at', { ascending: false })
    .limit(MAX_CHATS)
  if (error) return serverError('API /ai/chats', error)
  return NextResponse.json({ chats: (data ?? []).map(c => ({ id: c.id, title: c.title, updatedAt: c.updated_at })) })
}
