// Personal agent tokens (odd/tasks/agent-cli.md S1). Browser session only: no handler here passes
// agentRead, so a token can never list, create or revoke tokens.
import { NextRequest, NextResponse } from 'next/server'
import { requireUser, isAuthFailure } from '@/lib/api-auth'
import { generateAgentToken } from '@/lib/agent-tokens'
import { createServiceClient } from '@/lib/supabase-server'
import { serverError } from '@/lib/api/errors'
import { INVALID_JSON } from '@/lib/api/validation'

const COLUMNS = 'id, name, prefix, created_at'
const NAME_ERROR = 'El nombre debe tener entre 1 y 60 caracteres.'

export async function GET() {
  const auth = await requireUser()
  if (isAuthFailure(auth)) return auth.error
  const { supabase, user } = auth

  const { data, error } = await supabase
    .from('agent_tokens')
    .select(COLUMNS)
    .eq('user_id', user.id)
    .order('created_at', { ascending: false })
  if (error) return serverError('API /agent-tokens', error)

  return NextResponse.json({ tokens: data })
}

export async function POST(req: NextRequest) {
  const auth = await requireUser()
  if (isAuthFailure(auth)) return auth.error

  let body: unknown
  try {
    body = await req.json()
  } catch {
    return NextResponse.json({ error: INVALID_JSON }, { status: 400 })
  }
  const raw = (body as { name?: unknown } | null)?.name
  const name = typeof raw === 'string' ? raw.trim() : ''
  const length = [...name].length // code points, as the database's char_length counts them
  if (length < 1 || length > 60) return NextResponse.json({ error: NAME_ERROR }, { status: 400 })

  const { token, hash, prefix } = generateAgentToken()
  // The service role inserts: migration 056 grants `authenticated` no INSERT, so tokens are born here.
  const { data, error } = await createServiceClient()
    .from('agent_tokens')
    .insert({ user_id: auth.user.id, name, prefix, token_hash: hash })
    .select(COLUMNS)
    .single()
  if (error) return serverError('API /agent-tokens', error)

  // The only time the value leaves the server.
  return NextResponse.json({ ...data, token }, { status: 201 })
}
