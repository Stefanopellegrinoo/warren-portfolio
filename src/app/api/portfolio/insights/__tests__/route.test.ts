// @vitest-environment node
// odd/tasks/ai-experience.md S6, T8a: GET /api/portfolio/insights. Session only (an agent's read token is not accepted),
// answers { insights } from loadInsights, and a failure is a 500 without the cause.
import { describe, it, expect, vi, beforeEach } from 'vitest'
import { NextResponse } from 'next/server'
import { TOO_MANY_REQUESTS } from '@/lib/rate-limit'

const mockRequireUser = vi.fn()
vi.mock('@/lib/api-auth', () => ({ requireUser: (...a: unknown[]) => mockRequireUser(...a), isAuthFailure: (r: object) => 'error' in r }))
const mockRateLimit = vi.fn()
vi.mock('@/lib/rate-limit', async importOriginal => ({ ...(await importOriginal<typeof import('@/lib/rate-limit')>()), rateLimit: (...a: unknown[]) => mockRateLimit(...a) }))
const mockLoad = vi.fn()
vi.mock('@/lib/portfolio-insights', () => ({ loadInsights: (...a: unknown[]) => mockLoad(...a) }))

const { GET } = await import('../route')

const SB = { tag: 'session' }
const ROW = { ticker: 'AAPL', sector: 'Tecnología', change1w: 0.02, change1m: -0.1, changeYtd: 0.3 }

beforeEach(() => {
  vi.spyOn(console, 'error').mockImplementation(() => {})
  mockRequireUser.mockReset().mockResolvedValue({ supabase: SB, user: { id: 'u1' } })
  mockLoad.mockReset().mockResolvedValue([ROW])
  mockRateLimit.mockReset().mockResolvedValue(true)
})

describe('GET /api/portfolio/insights', () => {
  it('401 without a session: nothing is loaded', async () => {
    mockRequireUser.mockResolvedValue({ error: NextResponse.json({ error: 'Tu sesión venció. Volvé a ingresar.' }, { status: 401 }) })
    const res = await GET()
    expect(res.status).toBe(401)
    expect(await res.json()).toEqual({ error: 'Tu sesión venció. Volvé a ingresar.' })
    expect(mockLoad).not.toHaveBeenCalled()
  })

  it('is session only: requireUser is called without agentRead', async () => {
    await GET()
    expect(mockRequireUser.mock.calls[0]?.[0]?.agentRead).toBeFalsy()
  })

  it('answers { insights } for the caller', async () => {
    const res = await GET()
    expect(res.status).toBe(200)
    expect(await res.json()).toEqual({ insights: [ROW] })
    expect(mockLoad).toHaveBeenCalledWith(SB, 'u1')
  })

  it('a failure is a 500 that does not carry the cause', async () => {
    mockLoad.mockRejectedValue(new Error('secret sql detail'))
    const res = await GET()
    expect(res.status).toBe(500)
    expect(JSON.stringify(await res.json())).not.toContain('secret sql')
  })

  it('429 over the limit, keyed rl:insights:<user> at 30 per 60 s: nothing is loaded', async () => {
    mockRateLimit.mockResolvedValue(false)
    const res = await GET()
    expect(res.status).toBe(429)
    expect(res.headers.get('Retry-After')).toBe('60')
    expect(await res.json()).toEqual({ error: TOO_MANY_REQUESTS })
    expect(mockRateLimit).toHaveBeenCalledWith('rl:insights:u1', 30, 60)
    expect(mockLoad).not.toHaveBeenCalled()
  })

  it('a rate limiter that fails closes: the normal 500, no cause, nothing loaded', async () => {
    mockRateLimit.mockRejectedValue(new Error('redis secret detail'))
    const res = await GET()
    expect(res.status).toBe(500)
    expect(JSON.stringify(await res.json())).not.toContain('redis secret')
    expect(mockLoad).not.toHaveBeenCalled()
  })

  it('the limit is checked after the session: no session, no limiter call', async () => {
    mockRequireUser.mockResolvedValue({ error: NextResponse.json({ error: 'x' }, { status: 401 }) })
    await GET()
    expect(mockRateLimit).not.toHaveBeenCalled()
  })
})
