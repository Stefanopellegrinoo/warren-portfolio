// @vitest-environment node
// odd/tasks/ai-assistant.md S5, S6, "T3/T4 contract": PATCH records what the user did with an alert proposal.
// ai_messages has no UPDATE policy for `authenticated` (migration 057), so the ownership check is a session-client
// read under RLS and the write is a service-client update scoped by id, chat and user, only while still pending.
import { describe, it, expect, vi, beforeEach } from 'vitest'
import { NextRequest, NextResponse } from 'next/server'
import { makeDb, type Op, type Row } from '../../../../__tests__/fake-db'

const mockRequireUser = vi.fn()
vi.mock('@/lib/api-auth', () => ({ requireUser: (...a: unknown[]) => mockRequireUser(...a), isAuthFailure: (r: object) => 'error' in r }))
const mockConfigured = vi.fn()
vi.mock('@/lib/ai/crypto', () => ({ aiConfigured: () => mockConfigured() }))

let tables: Record<string, Row[]>
let sessionOps: Op[]
let serviceOps: Op[]
let dbError: unknown
const mockServiceDb = vi.fn()
vi.mock('@/lib/supabase-server', () => ({ createServiceClient: () => mockServiceDb() }))
const { PATCH } = await import('../route')

const CHAT = '3b241101-e2bb-4255-8caf-4136c566a962'
const NOT_FOUND = { error: 'No encontramos esa propuesta.' }
const ALERT = { ticker: 'GGAL', type: 'price', name: 'GGAL baja', operator: 'crosses_down', value: 6.5, color: null }
const patch = (body: unknown, chatId = CHAT, proposalId = 'p1') =>
  PATCH(new NextRequest('http://localhost/x', { method: 'PATCH', body: typeof body === 'string' ? body : JSON.stringify(body), headers: { 'content-type': 'application/json' } }), { params: { id: chatId, proposalId } })
const proposalRow = (over: Row = {}, status = 'pending') => ({
  id: 'm3', chat_id: CHAT, user_id: 'u1', role: 'tool', created_at: 't',
  content: { toolCallId: 'p1', name: 'propose_price_alert', result: { valid: true, alert: ALERT }, proposal: { status } }, ...over,
})

beforeEach(() => {
  tables = { ai_messages: [proposalRow()] }
  sessionOps = []
  serviceOps = []
  dbError = null
  mockConfigured.mockReset().mockReturnValue(true)
  mockRequireUser.mockReset().mockImplementation(async () => ({ supabase: makeDb(tables, sessionOps, { error: () => dbError }), user: { id: 'u1' } }))
  mockServiceDb.mockReset().mockImplementation(() => makeDb(tables, serviceOps))
})

describe('PATCH /api/ai/chats/[id]/proposals/[proposalId]', () => {
  it('401 without a session and touches nothing', async () => {
    mockRequireUser.mockResolvedValue({ error: NextResponse.json({ error: 'Tu sesión venció. Volvé a ingresar.' }, { status: 401 }) })
    expect((await patch({ status: 'created' })).status).toBe(401)
    expect(mockServiceDb).not.toHaveBeenCalled()
  })

  it('503 without the master key and touches nothing', async () => {
    mockConfigured.mockReturnValue(false)
    const res = await patch({ status: 'created' })
    expect(res.status).toBe(503)
    expect(await res.json()).toEqual({ error: 'El asistente no está configurado.' })
    expect(sessionOps).toEqual([])
    expect(mockServiceDb).not.toHaveBeenCalled()
  })

  it.each([['created'], ['cancelled']])('%s: 204 and the proposal status is stored, keeping the rest of the row', async status => {
    const res = await patch({ status })
    expect(res.status).toBe(204)
    expect(await res.text()).toBe('')
    expect(tables.ai_messages[0].content).toEqual({ toolCallId: 'p1', name: 'propose_price_alert', result: { valid: true, alert: ALERT }, proposal: { status } })
  })

  it('finds the row with the session client (RLS) by chat, user and tool call id, and writes with the service client scoped by id, chat, user and pending', async () => {
    await patch({ status: 'created' })
    expect(sessionOps[0]).toMatchObject({ table: 'ai_messages', op: 'select' })
    expect(sessionOps[0].filters).toEqual(expect.arrayContaining([['chat_id', CHAT], ['user_id', 'u1'], ['role', 'tool'], ['content->>toolCallId', 'p1']]))
    expect(serviceOps).toHaveLength(1)
    expect(serviceOps[0]).toMatchObject({ table: 'ai_messages', op: 'update' })
    expect(serviceOps[0].filters).toEqual(expect.arrayContaining([['id', 'm3'], ['chat_id', CHAT], ['user_id', 'u1'], ['content->proposal->>status', 'pending']]))
  })

  it.each([['created'], ['cancelled']])('409 when the proposal is already %s, and nothing is written', async status => {
    tables.ai_messages = [proposalRow({}, status)]
    const res = await patch({ status: 'cancelled' })
    expect(res.status).toBe(409)
    expect(await res.json()).toEqual({ error: 'Esa propuesta ya se resolvió.' })
    expect(serviceOps).toEqual([])
    expect((tables.ai_messages[0].content as Row).proposal).toEqual({ status })
  })

  it('409 when another request resolved it between the read and the write (the update matches no pending row)', async () => {
    mockRequireUser.mockImplementation(async () => {
      const session = makeDb(tables, sessionOps)
      return {
        user: { id: 'u1' },
        supabase: { from: (t: string) => { const c = session.from(t); const run = c.maybeSingle; c.maybeSingle = async () => { const r = await run(); ;(tables.ai_messages[0].content as Row).proposal = { status: 'created' }; return r }; return c } },
      }
    })
    const res = await patch({ status: 'cancelled' })
    expect(res.status).toBe(409)
    expect(await res.json()).toEqual({ error: 'Esa propuesta ya se resolvió.' })
    expect((tables.ai_messages[0].content as Row).proposal).toEqual({ status: 'created' })
  })

  it('404 for an unknown proposal, another user\'s, another chat\'s, and a tool row that is not a proposal', async () => {
    tables.ai_messages = [
      proposalRow({ id: 'a', user_id: 'u2' }),
      proposalRow({ id: 'b', chat_id: '4c352212-f3cc-4366-9dbf-5247d677b073' }),
      { id: 'c', chat_id: CHAT, user_id: 'u1', role: 'tool', created_at: 't', content: { toolCallId: 'q1', name: 'get_quotes', result: [] } },
    ]
    for (const proposalId of ['p1', 'q1', 'zzz']) {
      const res = await patch({ status: 'created' }, CHAT, proposalId)
      expect(res.status).toBe(404)
      expect(await res.json()).toEqual(NOT_FOUND)
    }
    expect(serviceOps).toEqual([])
  })

  it('404 for a non-uuid chat id without querying', async () => {
    const res = await patch({ status: 'created' }, 'nope')
    expect(res.status).toBe(404)
    expect(await res.json()).toEqual(NOT_FOUND)
    expect(sessionOps).toEqual([])
  })

  it.each([['not JSON', '{nope'], ['no status', {}], ['a status that is not allowed', { status: 'pending' }], ['an unknown status', { status: 'done' }], ['a status that is not a string', { status: 1 }]])('400 for %s, before any query', async (_n, body) => {
    const res = await patch(body)
    expect(res.status).toBe(400)
    expect(await res.json()).toEqual({ error: 'El estado debe ser "created" o "cancelled".' })
    expect(sessionOps).toEqual([])
    expect(mockServiceDb).not.toHaveBeenCalled()
  })

  it('a database failure on the read is a generic 500 that leaks nothing', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {})
    dbError = { message: 'relation "ai_messages" does not exist' }
    const res = await patch({ status: 'created' })
    expect(res.status).toBe(500)
    expect(await res.text()).not.toContain('relation')
  })

  it('a database failure on the write is a generic 500', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {})
    mockServiceDb.mockImplementation(() => makeDb(tables, serviceOps, { error: () => ({ message: 'down' }) }))
    expect((await patch({ status: 'created' })).status).toBe(500)
  })
})
