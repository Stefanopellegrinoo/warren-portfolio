// @vitest-environment node
// odd/tasks/ai-assistant.md S6, "T3/T4 contract": GET /api/ai/chats lists the caller's chats, newest first, at most 50.
import { describe, it, expect, vi, beforeEach } from 'vitest'
import { NextResponse } from 'next/server'
import { makeDb, type Op, type Row } from './fake-db'

const mockRequireUser = vi.fn()
vi.mock('@/lib/api-auth', () => ({ requireUser: (...a: unknown[]) => mockRequireUser(...a), isAuthFailure: (r: object) => 'error' in r }))
const mockConfigured = vi.fn()
vi.mock('@/lib/ai/crypto', () => ({ aiConfigured: () => mockConfigured() }))

let tables: Record<string, Row[]>
let ops: Op[]
let dbError: unknown
const { GET } = await import('../route')

const chat = (n: number, over: Row = {}) => ({ id: `c${n}`, user_id: 'u1', title: `Chat ${n}`, updated_at: `2026-12-01T00:00:${String(n).padStart(2, '0')}.000Z`, created_at: 'c', ...over })

beforeEach(() => {
  tables = { ai_chats: [] }
  ops = []
  dbError = null
  mockConfigured.mockReset().mockReturnValue(true)
  mockRequireUser.mockReset().mockImplementation(async () => ({ supabase: makeDb(tables, ops, { error: () => dbError }), user: { id: 'u1' } }))
})

describe('GET /api/ai/chats', () => {
  it('401 without a session and touches nothing; requireUser is called without agentRead', async () => {
    mockRequireUser.mockResolvedValue({ error: NextResponse.json({ error: 'Tu sesión venció. Volvé a ingresar.' }, { status: 401 }) })
    expect((await GET()).status).toBe(401)
    expect(ops).toEqual([])
    expect(mockRequireUser.mock.calls.every(a => a.length === 0 || a[0] === undefined)).toBe(true)
  })

  it('503 without the master key, after auth, touching nothing', async () => {
    mockConfigured.mockReturnValue(false)
    const res = await GET()
    expect(res.status).toBe(503)
    expect(await res.json()).toEqual({ error: 'El asistente no está configurado.' })
    expect(ops).toEqual([])
  })

  it('answers { chats: [] } for a user with none', async () => {
    const res = await GET()
    expect(res.status).toBe(200)
    expect(await res.json()).toEqual({ chats: [] })
  })

  it('lists only the caller\'s chats, newest first, as { id, title, updatedAt }', async () => {
    tables.ai_chats.push(chat(1), chat(3), chat(2), chat(9, { user_id: 'u2' }))
    const body = await (await GET()).json()
    expect(body).toEqual({
      chats: [
        { id: 'c3', title: 'Chat 3', updatedAt: '2026-12-01T00:00:03.000Z' },
        { id: 'c2', title: 'Chat 2', updatedAt: '2026-12-01T00:00:02.000Z' },
        { id: 'c1', title: 'Chat 1', updatedAt: '2026-12-01T00:00:01.000Z' },
      ],
    })
    expect(ops[0]).toMatchObject({ table: 'ai_chats', op: 'select', filters: [['user_id', 'u1']], cols: 'id, title, updated_at' })
  })

  it('returns at most 50', async () => {
    for (let n = 1; n <= 55; n++) tables.ai_chats.push(chat(n))
    const { chats } = await (await GET()).json()
    expect(chats).toHaveLength(50)
    expect(chats[0].id).toBe('c55')
  })

  it('a database failure is a generic 500 that leaks nothing', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {})
    dbError = { message: 'relation "ai_chats" does not exist' }
    const res = await GET()
    expect(res.status).toBe(500)
    expect(await res.text()).not.toContain('relation')
  })
})
