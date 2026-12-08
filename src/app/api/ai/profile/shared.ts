import { NextRequest, NextResponse } from 'next/server'
import { z } from 'zod'
import { isAuthFailure } from '@/lib/api-auth'
import { rateLimit, tooManyRequests } from '@/lib/rate-limit'
import { INVALID_JSON, firstIssueMessage } from '@/lib/api/validation'
import { signedIn } from '../chats/shared'

// What the profile routes share (odd/tasks/ai-experience.md S18, T10b): session only, the write limit and a bounded JSON body.

export const MAX_BODY_BYTES = 8192
export const WRITE_LIMIT = 30
export const WRITE_WINDOW_SEC = 60

/** Session only (no agent tokens), the 503 when the assistant is not configured, and the user's own session client (RLS). */
export const profileAuth = signedIn

/** The 429 response when the caller is writing too fast, else null. */
export async function writeLimited(userId: string): Promise<NextResponse | null> {
  return (await rateLimit(`rl:ai-profile:${userId}`, WRITE_LIMIT, WRITE_WINDOW_SEC)) ? null : tooManyRequests(WRITE_WINDOW_SEC)
}

/** The body as a validated value, or the 400 to send: bounded in bytes, JSON, and the schema's first message. */
export async function readBody<T>(req: NextRequest, schema: z.ZodType<T>): Promise<{ value: T } | { error: NextResponse }> {
  const bad = (message: string) => ({ error: NextResponse.json({ error: message }, { status: 400 }) })
  if (Number(req.headers.get('content-length') ?? 0) > MAX_BODY_BYTES) return bad(INVALID_JSON)
  const text = await req.text()
  if (new TextEncoder().encode(text).length > MAX_BODY_BYTES) return bad(INVALID_JSON)
  let raw: unknown
  try {
    raw = JSON.parse(text)
  } catch {
    return bad(INVALID_JSON)
  }
  const parsed = schema.safeParse(raw)
  return parsed.success ? { value: parsed.data } : bad(firstIssueMessage(parsed.error))
}

export { isAuthFailure }
