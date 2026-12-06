// GET and POST /api/ai/asset-analysis (odd/tasks/ai-experience.md S11, T9b): the AI analysis of an asset's balance, on request.
// GET only reads: the caller's stored analysis for the asset's current balance (as_of), or none, with the previous one when
// only an older balance is stored. It never generates. POST generates with the caller's own provider (their quota), stores
// it once and reads it back.
// Session only. The stored key is decrypted for the provider call; neither it nor a provider's message that echoes it is
// ever logged or returned.
import { NextRequest, NextResponse } from 'next/server'
import { z } from 'zod'
import { isAuthFailure } from '@/lib/api-auth'
import { marketDataMessage, serverError } from '@/lib/api/errors'
import { rateLimit, tooManyRequests } from '@/lib/rate-limit'
import { loadSettings } from '@/lib/ai/chat'
import { assetAsOf, generateAssetAnalysis, type AssetAnalysisResult } from '@/lib/ai/asset-analysis'
import { AssetError, getAssetPage } from '@/lib/fundamentals/service'
import { jsonError, signedIn } from '../chats/shared'

export const dynamic = 'force-dynamic'
export const runtime = 'nodejs'

const TAG = 'API /ai/asset-analysis'
const GENERATE_LIMIT = 5
const READ_LIMIT = 60
const WINDOW_SEC = 60
const TIMEOUT_MS = 60_000
const MAX_BODY_BYTES = 4 * 1024
const ANALYSIS_ERROR = 'No pudimos armar el análisis. Probá de nuevo en un rato.'
const INVALID = 'Ese ticker no es válido. Revisá cómo está escrito.'
const NOT_SET_UP = 'Configurá tu proveedor y API key.'
const COLUMNS = 'ticker, as_of, text, provider, model, created_at'

type Session = Extract<Awaited<ReturnType<typeof signedIn>>, { supabase: unknown }>['supabase']
interface Row { ticker: string; as_of: string; text: string; provider: string; model: string; created_at: string }

const tickerSchema = z.string().trim().min(1).max(40)
const shown = (r: Row) => ({ ticker: r.ticker, asOf: r.as_of, text: r.text, provider: r.provider, model: r.model, createdAt: r.created_at })
const failed = (message = ANALYSIS_ERROR) => NextResponse.json({ status: 'error', message })

const readOne = async (supabase: Session, userId: string, ticker: string, asOf: string): Promise<Row | null> => {
  const { data, error } = await supabase.from('ai_asset_analyses').select(COLUMNS).eq('user_id', userId).eq('ticker', ticker).eq('as_of', asOf).maybeSingle()
  if (error) throw error
  return (data as Row | null) ?? null
}
const readPrevious = async (supabase: Session, userId: string, ticker: string, asOf: string): Promise<Row | null> => {
  const { data, error } = await supabase.from('ai_asset_analyses').select(COLUMNS).eq('user_id', userId).eq('ticker', ticker).lt('as_of', asOf).order('as_of', { ascending: false }).limit(1).maybeSingle()
  if (error) throw error
  return (data as Row | null) ?? null
}

/** The asset page (cached by its own layer) for a ticker as asked, or the response for a ticker that is not one. */
async function loadPage(raw: string) {
  try {
    return { page: await getAssetPage(raw) }
  } catch (err) {
    if (err instanceof AssetError) {
      return { error: err.code === 'invalid' ? jsonError(INVALID, 400) : jsonError(marketDataMessage('NOT_FOUND'), 404) }
    }
    return { error: serverError(TAG, err) }
  }
}

export async function GET(req: NextRequest) {
  const auth = await signedIn()
  if (isAuthFailure(auth)) return auth.error
  const { supabase, user } = auth
  const userId = user.id

  const asked = tickerSchema.safeParse(req.nextUrl.searchParams.get('ticker'))
  if (!asked.success) return jsonError(INVALID, 400)

  try {
    if (!(await rateLimit(`rl:ai-asset-analysis-read:${userId}`, READ_LIMIT, WINDOW_SEC))) return tooManyRequests(WINDOW_SEC)
  } catch {
    // GET never calls the model: a down limiter must not hide an analysis that is already stored.
    console.error(`[${TAG}] rate limiter failed`) // fixed line: nothing from the error
  }

  try {
    if (!(await loadSettings(userId))) return NextResponse.json({ status: 'not_set_up' })
  } catch (err) {
    return serverError(TAG, err)
  }
  const loaded = await loadPage(asked.data)
  if (!loaded.page) return loaded.error
  const { page } = loaded
  const asOf = assetAsOf(page)
  if (asOf === null) return NextResponse.json({ status: 'unavailable' })

  try {
    const current = await readOne(supabase, userId, page.ticker, asOf)
    if (current) return NextResponse.json({ status: 'ready', analysis: shown(current) })
    const previous = await readPrevious(supabase, userId, page.ticker, asOf)
    return NextResponse.json(previous ? { status: 'none', stale: true, previous: shown(previous) } : { status: 'none' })
  } catch (err) {
    return serverError(TAG, err)
  }
}

export async function POST(req: NextRequest) {
  const auth = await signedIn()
  if (isAuthFailure(auth)) return auth.error
  const { supabase, user } = auth
  const userId = user.id

  try {
    if (!(await rateLimit(`rl:ai-asset-analysis:${userId}`, GENERATE_LIMIT, WINDOW_SEC))) return tooManyRequests(WINDOW_SEC)
  } catch {
    console.error(`[${TAG}] rate limiter failed`) // fixed line: nothing from the error
    return failed()
  }

  const body = await req.text()
  if (new TextEncoder().encode(body).length > MAX_BODY_BYTES) return jsonError(INVALID, 400)
  let raw: unknown
  try {
    raw = JSON.parse(body)
  } catch {
    return jsonError(INVALID, 400)
  }
  const asked = z.object({ ticker: tickerSchema }).safeParse(raw)
  if (!asked.success) return jsonError(INVALID, 400)

  let settings
  try {
    settings = await loadSettings(userId)
  } catch (err) {
    return serverError(TAG, err)
  }
  if (!settings) return jsonError(NOT_SET_UP, 409)

  const loaded = await loadPage(asked.data.ticker)
  if (!loaded.page) return loaded.error
  const { page } = loaded
  const asOf = assetAsOf(page)
  if (asOf === null) return NextResponse.json({ status: 'unavailable' }) // no balances: no model call

  try {
    // This balance is already analysed: the stored text is the answer and costs no quota.
    const existing = await readOne(supabase, userId, page.ticker, asOf)
    if (existing) return NextResponse.json({ status: 'ready', analysis: shown(existing) })
  } catch (err) {
    return serverError(TAG, err)
  }

  const ctrl = new AbortController()
  let timer: ReturnType<typeof setTimeout> | undefined
  // The statements and portfolio reads are not abortable: the race ends the request at the limit whatever is still running.
  const timeout = new Promise<AssetAnalysisResult>(resolve => {
    timer = setTimeout(() => { ctrl.abort(); resolve({ kind: 'error', message: ANALYSIS_ERROR }) }, TIMEOUT_MS)
  })
  // A client that leaves stops the provider call too.
  const leave = () => ctrl.abort()
  if (req.signal.aborted) leave()
  else req.signal.addEventListener('abort', leave, { once: true })
  let result: AssetAnalysisResult
  try {
    result = await Promise.race([generateAssetAnalysis({ supabase, userId, settings, page, signal: ctrl.signal }), timeout])
  } catch (err) {
    // only the error's name (TypeError, AbortError...): its message and stack could echo the key
    console.error(`[${TAG}] generation failed: ${err instanceof Error ? err.name : 'unknown'}`)
    result = { kind: 'error', message: ANALYSIS_ERROR }
  } finally {
    clearTimeout(timer)
    req.signal.removeEventListener('abort', leave)
  }

  if (result.kind === 'unavailable') return NextResponse.json({ status: 'unavailable' })
  if (result.kind === 'error') return failed(result.message.includes(settings.apiKey) ? ANALYSIS_ERROR : result.message)

  try {
    // ponytail: two tabs may both call the provider (a duplicate per click at most); the unique row keeps the first and both read it back.
    const { error } = await supabase
      .from('ai_asset_analyses')
      .upsert({ user_id: userId, ticker: page.ticker, as_of: result.asOf, text: result.text, provider: settings.provider, model: settings.model }, { onConflict: 'user_id,ticker,as_of', ignoreDuplicates: true })
    if (error) throw error
    const stored = await readOne(supabase, userId, page.ticker, result.asOf)
    if (!stored) throw new Error('analysis not found after storing it')
    return NextResponse.json({ status: 'ready', analysis: shown(stored) })
  } catch (err) {
    console.error(`[${TAG}] could not store the analysis:`, err) // supabase errors; the key is never part of them
    return failed()
  }
}
