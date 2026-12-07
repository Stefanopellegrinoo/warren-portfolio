// GET /api/ai/summary (odd/tasks/ai-experience.md S4, T7): the caller's summary of today. The stored one is returned as is;
// without one, a summary is generated with the caller's own provider (their quota), stored once and read back.
// Session only. The stored key is decrypted for the provider call; neither it nor a provider's message that echoes it is
// ever logged or returned.
import { NextResponse } from 'next/server'
import { isAuthFailure } from '@/lib/api-auth'
import { serverError } from '@/lib/api/errors'
import { rateLimit, tooManyRequests } from '@/lib/rate-limit'
import { argentinaDate } from '@/lib/utils'
import { loadSettings } from '@/lib/ai/chat'
import { generateDailySummary, type SummaryResult } from '@/lib/ai/summary'
import { signedIn } from '../chats/shared'

export const dynamic = 'force-dynamic'
export const runtime = 'nodejs'

const TAG = 'API /ai/summary'
const LIMIT = 10
const WINDOW_SEC = 60
const TIMEOUT_MS = 60_000
const TEXT_MAX = 4000 // the column's check (migration 060)
const SUMMARY_ERROR = 'No pudimos armar el resumen de hoy. Probá de nuevo en un rato.'
const COLUMNS = 'day, text, provider, model, created_at'

type Session = Extract<Awaited<ReturnType<typeof signedIn>>, { supabase: unknown }>['supabase']
interface Row { day: string; text: string; provider: string; model: string; created_at: string }

const ready = (r: Row) => NextResponse.json({ status: 'ready', summary: { day: r.day, text: r.text, provider: r.provider, model: r.model, createdAt: r.created_at } })
const failed = (message = SUMMARY_ERROR) => NextResponse.json({ status: 'error', message })

const readToday = async (supabase: Session, userId: string, day: string): Promise<Row | null> => {
  const { data, error } = await supabase.from('ai_daily_summaries').select(COLUMNS).eq('user_id', userId).eq('day', day).maybeSingle()
  if (error) throw error
  return (data as Row | null) ?? null
}

export async function GET() {
  const auth = await signedIn()
  if (isAuthFailure(auth)) return auth.error
  const { supabase, user } = auth
  const userId = user.id

  let settings
  let row: Row | null
  const day = argentinaDate()
  try {
    settings = await loadSettings(userId)
    if (!settings) return NextResponse.json({ status: 'not_set_up' })
    row = await readToday(supabase, userId, day)
  } catch (err) {
    return serverError(TAG, err)
  }
  if (row) return ready(row)

  // Only a generation spends the user's quota: reading the stored summary is not limited.
  let allowed: boolean
  try {
    allowed = await rateLimit(`rl:ai-summary:${userId}`, LIMIT, WINDOW_SEC)
  } catch {
    console.error(`[${TAG}] rate limiter failed`) // fixed line: nothing from the error
    return failed()
  }
  if (!allowed) return tooManyRequests(WINDOW_SEC)

  const ctrl = new AbortController()
  let timer: ReturnType<typeof setTimeout> | undefined
  // The portfolio read is not abortable: the race ends the request at the limit whatever is still running.
  const timeout = new Promise<SummaryResult>(resolve => {
    timer = setTimeout(() => { ctrl.abort(); resolve({ kind: 'error', message: SUMMARY_ERROR }) }, TIMEOUT_MS)
  })
  let result: SummaryResult
  try {
    result = await Promise.race([generateDailySummary({ supabase, userId, settings, day, signal: ctrl.signal }), timeout])
  } catch (err) {
    // only the error's name (TypeError, AbortError...): its message and stack could echo the key
    console.error(`[${TAG}] generation failed: ${err instanceof Error ? err.name : 'unknown'}`)
    result = { kind: 'error', message: SUMMARY_ERROR }
  } finally {
    clearTimeout(timer)
  }

  if (result.kind === 'empty') return NextResponse.json({ status: 'empty' })
  if (result.kind === 'error') return failed(result.message.includes(settings.apiKey) ? SUMMARY_ERROR : result.message)

  try {
    // ponytail: two tabs may both call the provider (at most one duplicate a day); the unique row keeps the first and both read it back.
    const { error } = await supabase
      .from('ai_daily_summaries')
      .upsert({ user_id: userId, day, text: result.text.trim().slice(0, TEXT_MAX), provider: settings.provider, model: settings.model }, { onConflict: 'user_id,day', ignoreDuplicates: true })
    if (error) throw error
    const stored = await readToday(supabase, userId, day)
    if (!stored) throw new Error('summary not found after storing it')
    return ready(stored)
  } catch (err) {
    console.error(`[${TAG}] could not store the summary:`, err) // supabase errors; the key is never part of them
    return failed()
  }
}
