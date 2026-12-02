import { NextRequest, NextResponse } from 'next/server'
import { getRedis, ensureRedisConnected } from '@/lib/redis'
import { requireUser, isAuthFailure } from '@/lib/api-auth'
import { loadPositionsPayload } from '@/lib/positions-payload'
import { setSummaryIfVersion, summaryPayload } from '@/lib/summary-cache'
import { serverError } from '@/lib/api/errors'
import { argentinaDate } from '@/lib/utils'

export const dynamic = 'force-dynamic'

export async function GET(req: NextRequest) {
  try {
    const authResult = await requireUser({ agentRead: true })
    if (isAuthFailure(authResult)) return authResult.error
    const { supabase, user } = authResult

    // ENSURE REDIS IS CONNECTED before any reads
    const redisOk = await ensureRedisConnected()
    const redis = redisOk ? getRedis() : null

    // 1. TRY REDIS CACHE (Sub-10ms path). One round trip also reads, BEFORE any ledger read, the
    //    version that guards leaving the summary computed below in Redis (same compare-and-set
    //    the worker and the derived series use), and whether an import is running.
    const [cached, lastRefreshRaw, version, importing] = redis
      ? await redis.mget(`summary:${user.id}`, 'system:last-refresh', `summary:version:${user.id}`, `importing:${user.id}`)
      : [null, null, null, null]
    const lastRefresh = lastRefreshRaw || null
    if (cached) {
      console.log(`[Cache Hit] Serving summary for ${user.id} from Redis`)
      const data = JSON.parse(cached)
      return NextResponse.json({ ...data, lastRefresh })
    }

    // 2. The portfolio now, valued (src/lib/positions-payload.ts, also what the AI tool reads).
    const { body, cacheable } = await loadPositionsPayload(supabase, user.id, argentinaDate())

    // 3. Leave the summary in Redis so the next request is a hit even when the worker does not
    //    run (evenings, weekends). Same payload and TTL as the worker, and the same guard: the
    //    write is discarded if invalidateUserCache bumped the version since it was read above.
    //    Not during an import (the worker skips it too), and not with a transient state that the
    //    TTL would pin while the next miss brings today's (`cacheable` is null then, and for an
    //    empty portfolio).
    if (redis && !importing && cacheable) {
      await setSummaryIfVersion(user.id, summaryPayload(cacheable.valued, cacheable.currencies), version)
        .catch(err => console.warn('[positions] summary cache write failed:', err))
    }

    const { currencies, ...rest } = body
    return NextResponse.json({ ...rest, lastRefresh, ...(currencies && { currencies }) })
  } catch (err) {
    return serverError('API /positions', err)
  }
}
