// The models a provider offers (odd/tasks/ai-assistant.md S1, S2): with the key the user is typing (not stored)
// or, without one, with the stored key of the same provider. Session only; the key never leaves the server.
import { NextRequest, NextResponse } from 'next/server'
import { z } from 'zod'
import { requireUser, isAuthFailure } from '@/lib/api-auth'
import { rateLimit, tooManyRequests } from '@/lib/rate-limit'
import { createServiceClient } from '@/lib/supabase-server'
import { serverError } from '@/lib/api/errors'
import { INVALID_JSON, firstIssueMessage } from '@/lib/api/validation'
import { aiConfigured, decryptApiKey } from '@/lib/ai/crypto'
import { ProviderError, getProvider, listModels } from '@/lib/ai/providers'

const TAG = 'API /ai/models'
const MAX_BODY_BYTES = 4096
const LIMIT = 10
const WINDOW_SEC = 60

const NOT_CONFIGURED = 'El asistente no está configurado.'
const UNKNOWN_PROVIDER = 'Proveedor desconocido.'
const KEY_ERROR = 'La API key debe tener entre 1 y 500 caracteres.'
const NOT_SET_UP = 'Configurá tu proveedor y API key.'
const PROVIDER_FAILED = 'No se pudo obtener la lista de modelos del proveedor.'

const bodySchema = z.object({
  provider: z.string({ error: UNKNOWN_PROVIDER }).refine(id => getProvider(id), { error: UNKNOWN_PROVIDER }),
  apiKey: z.string({ error: KEY_ERROR }).trim().min(1, KEY_ERROR).max(500, KEY_ERROR).optional(),
})

const error = (message: string, status: number) => NextResponse.json({ error: message }, { status })

export async function POST(req: NextRequest) {
  const auth = await requireUser()
  if (isAuthFailure(auth)) return auth.error
  if (!aiConfigured()) return error(NOT_CONFIGURED, 503)
  const userId = auth.user.id
  if (!(await rateLimit(`rl:ai-models:${userId}`, LIMIT, WINDOW_SEC))) return tooManyRequests(WINDOW_SEC)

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
  const { provider } = parsed.data

  let apiKey = parsed.data.apiKey
  if (!apiKey) {
    const { data, error: dbError } = await createServiceClient()
      .from('ai_settings')
      .select('provider, api_key_ciphertext')
      .eq('user_id', userId)
      .maybeSingle()
    if (dbError) return serverError(TAG, dbError)
    if (!data || data.provider !== provider) return error(NOT_SET_UP, 409)
    try {
      apiKey = decryptApiKey(data.api_key_ciphertext, userId)
    } catch (err) {
      return serverError(TAG, err)
    }
  }

  try {
    return NextResponse.json({ models: await listModels({ providerId: provider, apiKey, signal: req.signal }) })
  } catch (err) {
    if (err instanceof ProviderError) return error(err.message, 502)
    console.error(`[${TAG}] unexpected provider failure`) // not the error itself: it could echo the key
    return error(PROVIDER_FAILED, 502)
  }
}
