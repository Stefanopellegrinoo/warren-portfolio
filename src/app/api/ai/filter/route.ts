// POST /api/ai/filter (odd/tasks/ai-experience.md S6, T8b): "buscar en lenguaje natural". The user's own provider turns the
// query into a validated filter (src/lib/ai/filter.ts); the holdings UI applies it, so no number here comes from the model.
// Session only. The stored key is decrypted for the provider calls; neither it nor a provider message that echoes it, nor the
// model's raw output, is ever logged or returned.
import { NextRequest, NextResponse } from 'next/server'
import { z } from 'zod'
import { isAuthFailure } from '@/lib/api-auth'
import { serverError } from '@/lib/api/errors'
import { rateLimit, tooManyRequests } from '@/lib/rate-limit'
import { loadSettings } from '@/lib/ai/chat'
import { FILTER_ERROR, generateFilter } from '@/lib/ai/filter'
import { jsonError, signedIn } from '../chats/shared'

export const dynamic = 'force-dynamic'
export const runtime = 'nodejs'

const TAG = 'API /ai/filter'
const LIMIT = 20
const WINDOW_SEC = 60
const MAX_BODY_BYTES = 4 * 1024
const QUERY_ERROR = 'La búsqueda debe tener entre 1 y 300 caracteres.'
const NOT_SET_UP = 'Configurá tu proveedor y API key.'

const bodySchema = z.object({ query: z.string().trim().min(1).max(300) })

export async function POST(req: NextRequest) {
  const auth = await signedIn()
  if (isAuthFailure(auth)) return auth.error
  const { supabase, user } = auth
  const userId = user.id

  try {
    if (!(await rateLimit(`rl:ai-filter:${userId}`, LIMIT, WINDOW_SEC))) return tooManyRequests(WINDOW_SEC)
  } catch {
    console.error(`[${TAG}] rate limiter failed`) // fixed line: nothing from the error
    return NextResponse.json({ status: 'error', message: FILTER_ERROR })
  }

  const text = await req.text()
  if (new TextEncoder().encode(text).length > MAX_BODY_BYTES) return jsonError(QUERY_ERROR, 400)
  let raw: unknown
  try {
    raw = JSON.parse(text)
  } catch {
    return jsonError(QUERY_ERROR, 400)
  }
  const parsed = bodySchema.safeParse(raw)
  if (!parsed.success) return jsonError(QUERY_ERROR, 400)

  let settings
  try {
    settings = await loadSettings(userId)
  } catch (err) {
    return serverError(TAG, err)
  }
  if (!settings) return jsonError(NOT_SET_UP, 409)

  try {
    return NextResponse.json(await generateFilter({ supabase, userId, settings, query: parsed.data.query, signal: req.signal }))
  } catch (err) {
    // The portfolio read failed (supabase errors; the key is never part of them).
    return serverError(TAG, err)
  }
}
