// @vitest-environment node
// odd/tasks/ai-assistant.md S5, S6, "T3/T4 contract": PATCH records what the user did with an alert proposal.
// ai_messages has no UPDATE policy for `authenticated` (migration 057), so the ownership check is a session-client
// read under RLS and the write is a service-client update scoped by id, chat, user and the expected current status.
// Transitions (claim first, create, revert on failure): pending→created, pending→cancelled, created→pending.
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
const ROW = '7d9a1c52-0b6e-4f3a-9c1d-2e8f5a4b6c70'
const NOT_FOUND = { error: 'No encontramos esa propuesta.' }
const ALERT = { ticker: 'GGAL', type: 'price', name: 'GGAL baja', operator: 'crosses_down', value: 6.5, color: null }
const BAD_STATUS = { error: 'El estado debe ser "created", "cancelled" o "pending".' }
const ALLOWED = [['pending', 'created'], ['pending', 'cancelled'], ['created', 'pending']] as const
const DISALLOWED = [['pending', 'pending'], ['created', 'created'], ['created', 'cancelled'], ['cancelled', 'created'], ['cancelled', 'cancelled'], ['cancelled', 'pending']] as const
const patch = (body: unknown, chatId = CHAT, proposalId = ROW) =>
  PATCH(new NextRequest('http://localhost/x', { method: 'PATCH', body: typeof body === 'string' ? body : JSON.stringify(body), headers: { 'content-type': 'application/json' } }), { params: { id: chatId, proposalId } })
const proposalRow = (over: Row = {}, status = 'pending') => ({
  id: ROW, chat_id: CHAT, user_id: 'u1', role: 'tool', created_at: 't',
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

  it.each(ALLOWED)('%s → %s: 204 and the proposal status is stored, keeping the rest of the row', async (from, to) => {
    tables.ai_messages = [proposalRow({}, from)]
    const res = await patch({ status: to })
    expect(res.status).toBe(204)
    expect(await res.text()).toBe('')
    expect(tables.ai_messages[0].content).toEqual({ toolCallId: 'p1', name: 'propose_price_alert', result: { valid: true, alert: ALERT }, proposal: { status: to } })
  })

  // odd/tasks/ai-experience.md S18 (T10b): a profile note proposal is a tool row with the same `proposal` status, so the same claim works.
  it.each(ALLOWED)('a profile note proposal goes %s → %s the same way and keeps its note', async (from, to) => {
    const note = { text: 'Necesito cobrar una renta' }
    tables.ai_messages = [proposalRow({ content: { toolCallId: 'n1', name: 'propose_profile_note', result: { valid: true, note }, proposal: { status: from } } })]
    expect((await patch({ status: to })).status).toBe(204)
    expect(tables.ai_messages[0].content).toEqual({ toolCallId: 'n1', name: 'propose_profile_note', result: { valid: true, note }, proposal: { status: to } })
  })

  it.each(ALLOWED)('%s → %s: reads with the session client (RLS) and writes with the service client scoped by id, chat, user and the from status', async (from, to) => {
    tables.ai_messages = [proposalRow({}, from)]
    await patch({ status: to })
    expect(sessionOps[0]).toMatchObject({ table: 'ai_messages', op: 'select' })
    expect(sessionOps[0].filters).toEqual(expect.arrayContaining([['chat_id', CHAT], ['user_id', 'u1'], ['role', 'tool'], ['id', ROW]]))
    expect(serviceOps).toHaveLength(1)
    expect(serviceOps[0]).toMatchObject({ table: 'ai_messages', op: 'update' })
    expect(serviceOps[0].filters).toEqual(expect.arrayContaining([['id', ROW], ['chat_id', CHAT], ['user_id', 'u1'], ['content->proposal->>status', from]]))
  })

  it.each(DISALLOWED)('%s → %s: 409 and nothing is written', async (from, to) => {
    tables.ai_messages = [proposalRow({}, from)]
    const res = await patch({ status: to })
    expect(res.status).toBe(409)
    expect(await res.json()).toEqual({ error: 'Esa propuesta ya se resolvió.' })
    expect(serviceOps).toEqual([])
    expect((tables.ai_messages[0].content as Row).proposal).toEqual({ status: from })
  })

  it.each([['pending', 'cancelled', 'created'], ['pending', 'created', 'cancelled'], ['created', 'pending', 'cancelled']])('409 when another request moved the proposal from %s between the read and the write (%s lost to %s)', async (from, to, winner) => {
    tables.ai_messages = [proposalRow({}, from)]
    mockRequireUser.mockImplementation(async () => {
      const session = makeDb(tables, sessionOps)
      return {
        user: { id: 'u1' },
        supabase: { from: (t: string) => { const c = session.from(t); const run = c.maybeSingle; c.maybeSingle = async () => { const r = await run(); ;(tables.ai_messages[0].content as Row).proposal = { status: winner }; return r }; return c } },
      }
    })
    const res = await patch({ status: to })
    expect(res.status).toBe(409)
    expect(await res.json()).toEqual({ error: 'Esa propuesta ya se resolvió.' })
    expect((tables.ai_messages[0].content as Row).proposal).toEqual({ status: winner })
  })

  it('404 for an unknown proposal, another user\'s, another chat\'s, and a tool row that is not a proposal', async () => {
    const OTHER_ROW = '8e0b2d63-1c7f-4a4b-8d2e-3f9a6b5c7d81'
    const QUOTES_ROW = '9f1c3e74-2d80-4b5c-9e3f-4a0b7c6d8e92'
    tables.ai_messages = [
      proposalRow({ id: ROW, user_id: 'u2' }),
      proposalRow({ id: OTHER_ROW, chat_id: '4c352212-f3cc-4366-9dbf-5247d677b073' }),
      { id: QUOTES_ROW, chat_id: CHAT, user_id: 'u1', role: 'tool', created_at: 't', content: { toolCallId: 'q1', name: 'get_quotes', result: [] } },
    ]
    for (const proposalId of [ROW, OTHER_ROW, QUOTES_ROW, 'a0b1c2d3-e4f5-4a6b-8c7d-9e0f1a2b3c4d']) {
      const res = await patch({ status: 'created' }, CHAT, proposalId)
      expect(res.status).toBe(404)
      expect(await res.json()).toEqual(NOT_FOUND)
    }
    expect(serviceOps).toEqual([])
  })

  it.each(['p1', 'call_0', 'zzz', '123', '../x'])('404 for the non-uuid proposal id %s without querying', async proposalId => {
    const res = await patch({ status: 'created' }, CHAT, proposalId)
    expect(res.status).toBe(404)
    expect(await res.json()).toEqual(NOT_FOUND)
    expect(sessionOps).toEqual([])
    expect(mockServiceDb).not.toHaveBeenCalled()
  })

  it('two tool rows of one chat that share a provider tool-call id resolve independently', async () => {
    const SECOND = 'b1c2d3e4-f5a6-4b7c-9d8e-0f1a2b3c4d5e'
    tables.ai_messages = [proposalRow(), proposalRow({ id: SECOND })] // both have content.toolCallId 'p1'
    expect((await patch({ status: 'created' }, CHAT, ROW)).status).toBe(204)
    expect((tables.ai_messages[0].content as Row).proposal).toEqual({ status: 'created' })
    expect((tables.ai_messages[1].content as Row).proposal).toEqual({ status: 'pending' })
    expect((await patch({ status: 'cancelled' }, CHAT, SECOND)).status).toBe(204)
    expect((tables.ai_messages[0].content as Row).proposal).toEqual({ status: 'created' })
    expect((tables.ai_messages[1].content as Row).proposal).toEqual({ status: 'cancelled' })
    expect((await patch({ status: 'created' }, CHAT, SECOND)).status).toBe(409)
  })

  it('404 for a non-uuid chat id without querying', async () => {
    const res = await patch({ status: 'created' }, 'nope')
    expect(res.status).toBe(404)
    expect(await res.json()).toEqual(NOT_FOUND)
    expect(sessionOps).toEqual([])
  })

  it.each([['not JSON', '{nope'], ['no status', {}], ['a status that is not allowed', { status: 'resolved' }], ['an unknown status', { status: 'done' }], ['a status that is not a string', { status: 1 }]])('400 for %s, before any query', async (_n, body) => {
    const res = await patch(body)
    expect(res.status).toBe(400)
    expect(await res.json()).toEqual(BAD_STATUS)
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
