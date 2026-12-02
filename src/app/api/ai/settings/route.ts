// The user's AI assistant settings (odd/tasks/ai-assistant.md S1, S2): provider, model and an API key that is
// stored encrypted (src/lib/ai/crypto.ts, bound to the user id). The browser only learns whether a key is set.
// ai_settings has no grant for `authenticated` (migration 057), so every access here goes through the service
// role with an explicit user_id filter, after requireUser() verified the session.
import { NextRequest, NextResponse } from 'next/server'
import { z } from 'zod'
import { requireUser, isAuthFailure } from '@/lib/api-auth'
import { rateLimit, tooManyRequests } from '@/lib/rate-limit'
import { createServiceClient } from '@/lib/supabase-server'
import { serverError } from '@/lib/api/errors'
import { INVALID_JSON, firstIssueMessage } from '@/lib/api/validation'
import { aiConfigured, encryptApiKey } from '@/lib/ai/crypto'
import { PROVIDERS, getProvider } from '@/lib/ai/providers'

const TAG = 'API /ai/settings'
const COLUMNS = 'provider, model, updated_at'
const MAX_BODY_BYTES = 4096
const WRITE_LIMIT = 10
const WRITE_WINDOW_SEC = 60

const NOT_CONFIGURED = 'El asistente no está configurado.'
const KEY_REQUIRED = 'Ingresá la API key del proveedor.'
const UNKNOWN_PROVIDER = 'Proveedor desconocido.'
const MODEL_ERROR = 'El modelo debe tener entre 1 y 200 caracteres.'
const KEY_ERROR = 'La API key debe tener entre 1 y 500 caracteres.'

const bodySchema = z.object({
  provider: z.string({ error: UNKNOWN_PROVIDER }).refine(id => getProvider(id), { error: UNKNOWN_PROVIDER }),
  model: z.string({ error: MODEL_ERROR }).trim().min(1, MODEL_ERROR).max(200, MODEL_ERROR),
  apiKey: z.string({ error: KEY_ERROR }).trim().min(1, KEY_ERROR).max(500, KEY_ERROR).optional(),
})

const error = (message: string, status: number) => NextResponse.json({ error: message }, { status })

type Row = { provider: string; model: string; updated_at: string }
const view = (row: Row | null) => ({
  providers: PROVIDERS.map(({ id, label, note }) => ({ id, label, ...(note ? { note } : {}) })),
  settings: row ? { provider: row.provider, model: row.model, hasKey: true, updatedAt: row.updated_at } : null,
})

async function signedIn() {
  const auth = await requireUser()
  if (isAuthFailure(auth)) return auth
  if (!aiConfigured()) return { error: error(NOT_CONFIGURED, 503) }
  return auth
}

export async function GET() {
  const auth = await signedIn()
  if (isAuthFailure(auth)) return auth.error

  const { data, error: dbError } = await createServiceClient()
    .from('ai_settings')
    .select(COLUMNS)
    .eq('user_id', auth.user.id)
    .maybeSingle()
  if (dbError) return serverError(TAG, dbError)
  return NextResponse.json(view(data as Row | null))
}

export async function PUT(req: NextRequest) {
  const auth = await signedIn()
  if (isAuthFailure(auth)) return auth.error
  const userId = auth.user.id
  if (!(await rateLimit(`rl:ai-settings:${userId}`, WRITE_LIMIT, WRITE_WINDOW_SEC))) return tooManyRequests(WRITE_WINDOW_SEC)

  if (Number(req.headers.get('content-length') ?? 0) > MAX_BODY_BYTES) return error(INVALID_JSON, 400)
  const text = await req.text()
  if (new TextEncoder().encode(text).length > MAX_BODY_BYTES) return error(INVALID_JSON, 400)
  let raw: unknown
  try {
    raw = JSON.parse(text)
  } catch {
    return error(INVALID_JSON, 400)
  }
  const parsed = bodySchema.safeParse(raw)
  if (!parsed.success) return error(firstIssueMessage(parsed.error), 400)
  const { provider, model, apiKey } = parsed.data

  const db = createServiceClient()
  const { data: existing, error: readError } = await db.from('ai_settings').select(COLUMNS).eq('user_id', userId).maybeSingle()
  if (readError) return serverError(TAG, readError)
  // A key belongs to one provider: without a new key only the same provider's stored key can be kept.
  if (!apiKey && (existing as Row | null)?.provider !== provider) return error(KEY_REQUIRED, 400)

  const fields = { provider, model, updated_at: new Date().toISOString() }
  // Upsert only with a key: an upsert without api_key_ciphertext would fail its NOT NULL before the conflict is seen.
  const { data, error: writeError } = apiKey
    ? await db.from('ai_settings').upsert({ user_id: userId, ...fields, api_key_ciphertext: encryptApiKey(apiKey, userId) }, { onConflict: 'user_id' }).select(COLUMNS).single()
    : await db.from('ai_settings').update(fields).eq('user_id', userId).select(COLUMNS).maybeSingle()
  if (writeError) return serverError(TAG, writeError)
  if (!data) return error(KEY_REQUIRED, 400) // the row was deleted between the read and the update
  return NextResponse.json(view(data as Row))
}

export async function DELETE() {
  const auth = await signedIn()
  if (isAuthFailure(auth)) return auth.error

  const { error: dbError } = await createServiceClient().from('ai_settings').delete().eq('user_id', auth.user.id)
  if (dbError) return serverError(TAG, dbError)
  return new NextResponse(null, { status: 204 })
}
