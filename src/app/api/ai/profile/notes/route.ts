// PATCH / DELETE /api/ai/profile/notes (odd/tasks/ai-experience.md S18, T10b): the short notes of the investor profile.
// PATCH { text } adds one (this is what the assistant's "Recordar" button calls: a proposal stores nothing until the click) and
// PATCH { id, text } edits one; DELETE ?id= removes one. Session client (RLS owner-only), the text cleaned and bounded, at most 20
// notes. Both answer the notes that are left, so the tab replaces its list.
import { randomUUID } from 'node:crypto'
import { NextRequest, NextResponse } from 'next/server'
import { z } from 'zod'
import { serverError } from '@/lib/api/errors'
import { cleanNote, normalizeProfile, NOTE_MAX, NOTES_MAX, PROFILE_COLUMNS, type Note } from '@/lib/ai/profile'
import { isAuthFailure, profileAuth, readBody, writeLimited } from '../shared'

export const dynamic = 'force-dynamic'
export const runtime = 'nodejs'

const TAG = 'API /ai/profile/notes'
const NOTE_ERROR = `La nota debe tener entre 1 y ${NOTE_MAX} caracteres.`
const FULL = `Ya tenés ${NOTES_MAX} notas. Borrá alguna para sumar otra.`
const NOT_FOUND = 'No encontramos esa nota.'
const ID_ERROR = 'Falta el id de la nota.'

const bodySchema = z.object({
  id: z.string().min(1).max(100).optional(),
  text: z.unknown().transform(t => cleanNote(t)).refine((t): t is string => t !== null, NOTE_ERROR),
})

type Auth = Exclude<Awaited<ReturnType<typeof profileAuth>>, { error: unknown }>
const error = (message: string, status: number) => NextResponse.json({ error: message }, { status })

/** The caller's notes, sanitised. Throws on a database error. */
async function readNotes(auth: Auth): Promise<Note[]> {
  const { data, error: dbError } = await auth.supabase.from('ai_investor_profile').select('notes').eq('user_id', auth.user.id).maybeSingle()
  if (dbError) throw dbError
  return normalizeProfile(data).notes
}

/**
 * Stores the notes (creating the row when there is none: only `notes` and `updated_at` are written, so the rest of the profile is
 * as it was) and answers what is stored.
 * ponytail: a read, a change and a write, not atomic: two tabs changing notes at the same instant can lose one change. Upgrade
 * path: a SQL function that edits the array in one statement.
 */
async function writeNotes(auth: Auth, notes: Note[]) {
  const { data, error: dbError } = await auth.supabase
    .from('ai_investor_profile')
    .upsert({ user_id: auth.user.id, notes: notes.map(n => ({ id: n.id, text: n.text, created_at: n.createdAt })), updated_at: new Date().toISOString() }, { onConflict: 'user_id' })
    .select(PROFILE_COLUMNS)
    .single()
  if (dbError) throw dbError
  return NextResponse.json({ notes: normalizeProfile(data).notes })
}

export async function PATCH(req: NextRequest) {
  const auth = await profileAuth()
  if (isAuthFailure(auth)) return auth.error
  const limited = await writeLimited(auth.user.id)
  if (limited) return limited

  const body = await readBody(req, bodySchema)
  if ('error' in body) return body.error
  const { id, text } = body.value

  try {
    const notes = await readNotes(auth)
    if (id === undefined) {
      if (notes.length >= NOTES_MAX) return error(FULL, 409)
      return await writeNotes(auth, [...notes, { id: randomUUID(), text, createdAt: new Date().toISOString() }])
    }
    if (!notes.some(n => n.id === id)) return error(NOT_FOUND, 404)
    return await writeNotes(auth, notes.map(n => (n.id === id ? { ...n, text } : n)))
  } catch (err) {
    return serverError(TAG, err)
  }
}

export async function DELETE(req: NextRequest) {
  const auth = await profileAuth()
  if (isAuthFailure(auth)) return auth.error
  const limited = await writeLimited(auth.user.id)
  if (limited) return limited

  const id = req.nextUrl.searchParams.get('id')
  if (!id) return error(ID_ERROR, 400)
  try {
    const notes = await readNotes(auth)
    if (!notes.some(n => n.id === id)) return error(NOT_FOUND, 404)
    return await writeNotes(auth, notes.filter(n => n.id !== id))
  } catch (err) {
    return serverError(TAG, err)
  }
}
