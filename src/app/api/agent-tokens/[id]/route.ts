// Revoke a personal agent token (odd/tasks/agent-cli.md S1). Browser session only. The session
// client deletes under RLS; a cached owner lookup keeps a revoked token alive for up to 60 s.
import { NextRequest, NextResponse } from 'next/server'
import { requireUser, isAuthFailure } from '@/lib/api-auth'
import { serverError } from '@/lib/api/errors'
import { UUIDSchema } from '@/lib/schemas/common'

const notFound = () => NextResponse.json({ error: 'No encontramos ese token.' }, { status: 404 })

export async function DELETE(_req: NextRequest, { params }: { params: { id: string } }) {
  const auth = await requireUser()
  if (isAuthFailure(auth)) return auth.error
  if (!UUIDSchema.safeParse(params.id).success) return notFound()
  const { supabase, user } = auth

  const { data, error } = await supabase
    .from('agent_tokens')
    .delete()
    .eq('id', params.id)
    .eq('user_id', user.id)
    .select('id')
  if (error) return serverError('API /agent-tokens/[id]', error)
  if (!data?.length) return notFound()

  return new NextResponse(null, { status: 204 })
}
