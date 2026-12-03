import { NextResponse } from 'next/server'
import { requireUser, isAuthFailure } from '@/lib/api-auth'
import { aiConfigured } from '@/lib/ai/crypto'

export const NOT_CONFIGURED = 'El asistente no está configurado.'
export const CHAT_NOT_FOUND = 'No encontramos ese chat.'

export const jsonError = (message: string, status: number) => NextResponse.json({ error: message }, { status })

// Shape check for ids that come from the URL or the body: a non-uuid is a 404 without querying
// (Postgres would otherwise raise 22P02). A regex, not zod's .uuid(), which also demands a version nibble.
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i
export const isUuid = (v: unknown): v is string => typeof v === 'string' && UUID.test(v)

/** Session only (no agent tokens), then the 503 when the assistant is not configured. */
export async function signedIn() {
  const auth = await requireUser()
  if (isAuthFailure(auth)) return auth
  if (!aiConfigured()) return { error: jsonError(NOT_CONFIGURED, 503) }
  return auth
}
