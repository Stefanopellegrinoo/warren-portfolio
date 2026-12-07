// GET / PUT / DELETE /api/ai/profile (odd/tasks/ai-experience.md S18, S19, T10b): the caller's investor profile.
// Session only. Everything goes through the session client (RLS owner-only, migration 062) with the caller's id.
// PUT writes the form (the five choices, the free text and the recommendation level) and never the notes, which have their own
// route; DELETE removes the whole row, notes included. The user's text is cleaned and bounded here and again when it is read.
import { NextRequest, NextResponse } from 'next/server'
import { z } from 'zod'
import { serverError } from '@/lib/api/errors'
import {
  cleanUserText, CURRENCIES, EXPERIENCES, FREE_TEXT_MAX, HORIZONS, LEVELS, normalizeProfile, OBJECTIVES, PROFILE_COLUMNS, RISKS,
} from '@/lib/ai/profile'
import { isAuthFailure, profileAuth, readBody, writeLimited } from './shared'

export const dynamic = 'force-dynamic'
export const runtime = 'nodejs'

const TAG = 'API /ai/profile'
const TEXT_ERROR = `El texto puede tener hasta ${FREE_TEXT_MAX} caracteres.`

/** One choice of a list; absent or null is "not answered". */
const choice = (list: readonly [string, ...string[]], message: string) => z.enum(list, { error: message }).nullish().transform(v => v ?? null)

const bodySchema = z.object({
  objective: choice(OBJECTIVES, 'El objetivo no es válido.'),
  horizon: choice(HORIZONS, 'El plazo no es válido.'),
  risk: choice(RISKS, 'La tolerancia al riesgo no es válida.'),
  experience: choice(EXPERIENCES, 'La experiencia no es válida.'),
  currency: choice(CURRENCIES, 'La moneda no es válida.'),
  freeText: z.string({ error: TEXT_ERROR }).optional().transform(s => cleanUserText(s ?? '')).refine(s => [...s].length <= FREE_TEXT_MAX, TEXT_ERROR),
  recommendationLevel: z.enum(LEVELS, { error: 'El nivel de recomendación no es válido.' }).default('opinion'),
})

export async function GET() {
  const auth = await profileAuth()
  if (isAuthFailure(auth)) return auth.error

  const { data, error } = await auth.supabase.from('ai_investor_profile').select(PROFILE_COLUMNS).eq('user_id', auth.user.id).maybeSingle()
  if (error) return serverError(TAG, error)
  return NextResponse.json({ profile: data ? normalizeProfile(data) : null })
}

export async function PUT(req: NextRequest) {
  const auth = await profileAuth()
  if (isAuthFailure(auth)) return auth.error
  const userId = auth.user.id
  const limited = await writeLimited(userId)
  if (limited) return limited

  const body = await readBody(req, bodySchema)
  if ('error' in body) return body.error
  const { freeText, recommendationLevel, ...choices } = body.value

  // Only these columns: on a second save the upsert leaves `notes` as it is.
  const { data, error } = await auth.supabase
    .from('ai_investor_profile')
    .upsert({ user_id: userId, ...choices, free_text: freeText, recommendation_level: recommendationLevel, updated_at: new Date().toISOString() }, { onConflict: 'user_id' })
    .select(PROFILE_COLUMNS)
    .single()
  if (error) return serverError(TAG, error)
  return NextResponse.json({ profile: normalizeProfile(data) })
}

export async function DELETE() {
  const auth = await profileAuth()
  if (isAuthFailure(auth)) return auth.error
  const limited = await writeLimited(auth.user.id)
  if (limited) return limited

  const { error } = await auth.supabase.from('ai_investor_profile').delete().eq('user_id', auth.user.id)
  if (error) return serverError(TAG, error)
  return new NextResponse(null, { status: 204 })
}
