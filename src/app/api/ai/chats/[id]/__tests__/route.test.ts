// @vitest-environment node
// odd/tasks/ai-assistant.md S6, "T3/T4 contract": GET reopens a chat with its tool rows folded into the assistant
// message that called them; DELETE removes it (its messages cascade). Foreign, unknown and malformed ids are 404.
import { describe, it, expect, vi, beforeEach } from 'vitest'
import { NextResponse } from 'next/server'
import { makeDb, type Op, type Row } from '../../__tests__/fake-db'

const mockRequireUser = vi.fn()
vi.mock('@/lib/api-auth', () => ({ requireUser: (...a: unknown[]) => mockRequireUser(...a), isAuthFailure: (r: object) => 'error' in r }))
const mockConfigured = vi.fn()
vi.mock('@/lib/ai/crypto', () => ({ aiConfigured: () => mockConfigured() }))

let tables: Record<string, Row[]>
let ops: Op[]
let dbError: unknown
const { GET, DELETE } = await import('../route')

const ID = '3b241101-e2bb-4255-8caf-4136c566a962'
const OTHER = '4c352212-f3cc-4366-9dbf-5247d677b073'
const NOT_FOUND = { error: 'No encontramos ese chat.' }
const params = (id: string) => ({ params: { id } })
const msg = (n: number, role: string, content: unknown, over: Row = {}) => ({ id: `m${n}`, chat_id: ID, user_id: 'u1', role, content, created_at: `2026-12-01T00:00:${String(n).padStart(2, '0')}.000Z`, ...over })
const ALERT = { ticker: 'GGAL', type: 'price', name: 'GGAL baja', operator: 'crosses_down', value: 6.5, color: null }

beforeEach(() => {
  tables = { ai_chats: [{ id: ID, user_id: 'u1', title: 'Mi chat', updated_at: '2026-12-01T10:00:00.000Z' }], ai_messages: [] }
  ops = []
  dbError = null
  mockConfigured.mockReset().mockReturnValue(true)
  mockRequireUser.mockReset().mockImplementation(async () => ({ supabase: makeDb(tables, ops, { error: () => dbError }), user: { id: 'u1' } }))
})

describe.each([
  ['GET', () => GET(new Request('http://localhost'), params(ID))],
  ['DELETE', () => DELETE(new Request('http://localhost'), params(ID))],
])('%s session and configuration', (_n, call) => {
  it('401 without a session and touches nothing', async () => {
    mockRequireUser.mockResolvedValue({ error: NextResponse.json({ error: 'Tu sesión venció. Volvé a ingresar.' }, { status: 401 }) })
    expect((await call()).status).toBe(401)
    expect(ops).toEqual([])
  })

  it('503 without the master key and touches nothing', async () => {
    mockConfigured.mockReturnValue(false)
    const res = await call()
    expect(res.status).toBe(503)
    expect(await res.json()).toEqual({ error: 'El asistente no está configurado.' })
    expect(ops).toEqual([])
  })

  it.each(['nope', '123', '../x'])('404 for the non-uuid id %s without querying', async id => {
    const res = await (_n === 'GET' ? GET(new Request('http://localhost'), params(id)) : DELETE(new Request('http://localhost'), params(id)))
    expect(res.status).toBe(404)
    expect(await res.json()).toEqual(NOT_FOUND)
    expect(ops).toEqual([])
  })

  it('404 for an unknown chat and for another user\'s chat', async () => {
    tables.ai_chats = [{ id: OTHER, user_id: 'u2', title: 'Ajeno', updated_at: 'x' }]
    for (const id of [ID, OTHER]) {
      const res = await (_n === 'GET' ? GET(new Request('http://localhost'), params(id)) : DELETE(new Request('http://localhost'), params(id)))
      expect(res.status).toBe(404)
      expect(await res.json()).toEqual(NOT_FOUND)
    }
    expect(tables.ai_chats).toHaveLength(1)
  })
})

describe('GET /api/ai/chats/[id]', () => {
  it('answers the chat and its messages oldest first, reading only this user\'s rows', async () => {
    tables.ai_messages.push(
      msg(2, 'assistant', { text: 'Hola Warren' }),
      msg(1, 'user', { text: 'Hola', context: { path: '/' } }),
      msg(3, 'user', { text: 'ajeno' }, { user_id: 'u2' }),
      msg(4, 'user', { text: 'otro chat' }, { chat_id: OTHER }),
    )
    const res = await GET(new Request('http://localhost'), params(ID))
    expect(res.status).toBe(200)
    expect(await res.json()).toEqual({
      chat: { id: ID, title: 'Mi chat', updatedAt: '2026-12-01T10:00:00.000Z' },
      messages: [
        { id: 'm1', role: 'user', text: 'Hola' },
        { id: 'm2', role: 'assistant', text: 'Hola Warren' },
      ],
    })
    expect(ops.find(o => o.table === 'ai_chats')?.filters).toEqual([['id', ID], ['user_id', 'u1']])
    expect(ops.find(o => o.table === 'ai_messages')?.filters).toEqual([['chat_id', ID], ['user_id', 'u1']])
  })

  it('folds the tool rows into the assistant message that called them: proposals with their status, tool rows never listed', async () => {
    tables.ai_messages.push(
      msg(1, 'user', { text: 'Avisame si GGAL cae' }),
      msg(2, 'assistant', { text: 'Armo la alerta.', toolCalls: [{ id: 'p1', name: 'propose_price_alert', input: {} }, { id: 'q1', name: 'get_quotes', input: {} }] }),
      msg(3, 'tool', { toolCallId: 'p1', name: 'propose_price_alert', result: { valid: true, alert: ALERT }, proposal: { status: 'created' } }),
      msg(4, 'tool', { toolCallId: 'q1', name: 'get_quotes', result: [{ ticker: 'GGAL' }] }),
      msg(5, 'assistant', { text: 'Confirmala en la tarjeta.' }),
    )
    const { messages } = await (await GET(new Request('http://localhost'), params(ID))).json()
    expect(messages).toEqual([
      { id: 'm1', role: 'user', text: 'Avisame si GGAL cae' },
      { id: 'm2', role: 'assistant', text: 'Armo la alerta.', proposals: [{ proposalId: 'm3', alert: ALERT, status: 'created' }] },
      { id: 'm5', role: 'assistant', text: 'Confirmala en la tarjeta.' },
    ])
  })

  it('gives each proposal the id of its own tool row when a provider repeats its tool-call id across turns', async () => {
    tables.ai_messages.push(
      msg(1, 'assistant', { text: 'Una', toolCalls: [{ id: 'call_0', name: 'propose_price_alert', input: {} }] }),
      msg(2, 'tool', { toolCallId: 'call_0', name: 'propose_price_alert', result: { valid: true, alert: ALERT }, proposal: { status: 'created' } }),
      msg(3, 'assistant', { text: 'Otra', toolCalls: [{ id: 'call_0', name: 'propose_price_alert', input: {} }] }),
      msg(4, 'tool', { toolCallId: 'call_0', name: 'propose_price_alert', result: { valid: true, alert: ALERT }, proposal: { status: 'pending' } }),
    )
    const { messages } = await (await GET(new Request('http://localhost'), params(ID))).json()
    expect(messages).toEqual([
      { id: 'm1', role: 'assistant', text: 'Una', proposals: [{ proposalId: 'm2', alert: ALERT, status: 'created' }] },
      { id: 'm3', role: 'assistant', text: 'Otra', proposals: [{ proposalId: 'm4', alert: ALERT, status: 'pending' }] },
    ])
  })

  it('shows a pending proposal as pending and keeps an assistant message that has only proposals', async () => {
    tables.ai_messages.push(
      msg(1, 'assistant', { text: '', toolCalls: [{ id: 'p1', name: 'propose_price_alert', input: {} }] }),
      msg(2, 'tool', { toolCallId: 'p1', name: 'propose_price_alert', result: { valid: true, alert: ALERT }, proposal: { status: 'pending' } }),
    )
    const { messages } = await (await GET(new Request('http://localhost'), params(ID))).json()
    expect(messages).toEqual([{ id: 'm1', role: 'assistant', text: '', proposals: [{ proposalId: 'm2', alert: ALERT, status: 'pending' }] }])
  })

  // odd/tasks/ai-experience.md S18 (T10b): a profile note proposal is folded apart from the alert proposals, with its status.
  it('folds a profile note proposal into noteProposals, with its status, apart from the alert proposals', async () => {
    const note = { text: 'Necesito cobrar una renta' }
    tables.ai_messages.push(
      msg(1, 'assistant', { text: 'Te lo propongo.', toolCalls: [{ id: 'n1', name: 'propose_profile_note', input: {} }, { id: 'p1', name: 'propose_price_alert', input: {} }] }),
      msg(2, 'tool', { toolCallId: 'n1', name: 'propose_profile_note', result: { valid: true, note }, proposal: { status: 'created' } }),
      msg(3, 'tool', { toolCallId: 'p1', name: 'propose_price_alert', result: { valid: true, alert: ALERT }, proposal: { status: 'pending' } }),
    )
    const { messages } = await (await GET(new Request('http://localhost'), params(ID))).json()
    expect(messages).toEqual([{
      id: 'm1', role: 'assistant', text: 'Te lo propongo.',
      noteProposals: [{ proposalId: 'm2', note, status: 'created' }],
      proposals: [{ proposalId: 'm3', alert: ALERT, status: 'pending' }],
    }])
  })

  it('keeps an assistant message that has only a pending note proposal, and never lists an invalid one', async () => {
    tables.ai_messages.push(
      msg(1, 'assistant', { text: '', toolCalls: [{ id: 'n1', name: 'propose_profile_note', input: {} }] }),
      msg(2, 'tool', { toolCallId: 'n1', name: 'propose_profile_note', result: { valid: true, note: { text: 'x' } }, proposal: { status: 'pending' } }),
      msg(3, 'assistant', { text: '', toolCalls: [{ id: 'n2', name: 'propose_profile_note', input: {} }] }),
      msg(4, 'tool', { toolCallId: 'n2', name: 'propose_profile_note', result: { valid: false, error: 'La nota debe tener entre 1 y 200 caracteres.' } }),
    )
    const { messages } = await (await GET(new Request('http://localhost'), params(ID))).json()
    expect(messages).toEqual([{ id: 'm1', role: 'assistant', text: '', noteProposals: [{ proposalId: 'm2', note: { text: 'x' }, status: 'pending' }] }])
  })

  it('drops an assistant message that only called read tools (no text, no proposal): the UI would show an empty bubble', async () => {
    tables.ai_messages.push(
      msg(1, 'user', { text: 'GGAL?' }),
      msg(2, 'assistant', { text: '', toolCalls: [{ id: 'q1', name: 'get_quotes', input: {} }] }),
      msg(3, 'tool', { toolCallId: 'q1', name: 'get_quotes', result: [] }),
      msg(4, 'assistant', { text: '7 USD' }),
    )
    const { messages } = await (await GET(new Request('http://localhost'), params(ID))).json()
    expect(messages.map((m: Row) => m.id)).toEqual(['m1', 'm4'])
  })

  describe('data blocks (the quotes an answer read, with their source)', () => {
    const QUOTES = [{ ticker: 'GGAL', price: 7.5, change: 0.06, change_pct: 0.8, last_updated: '2026-12-05T15:00:00.000Z', extended: null }]
    const QUOTE_ITEM = { ticker: 'GGAL', price: 7.5, currency: 'USD', changePct: 0.008, updatedAt: '2026-12-05T15:00:00.000Z' }
    const PORTFOLIO = { positions: [{ id: 'x', ticker: 'BCBA:GGAL', market_value: 60, pnl: 10, pnl_pct: 0.2, day_change_pct: 0.031 }], onPositions: [], summary: { total_market_value: 120 } }
    const get = async () => (await (await GET(new Request('http://localhost'), params(ID))).json()).messages

    it('folds the get_quotes tool row into the assistant message that called it, with its source; a stored get_portfolio row (also from old chats) adds nothing and the raw result never leaves', async () => {
      tables.ai_messages.push(
        msg(1, 'assistant', { text: 'Así viene.', toolCalls: [{ id: 'a', name: 'get_portfolio', input: {} }, { id: 'b', name: 'get_quotes', input: {} }] }),
        msg(2, 'tool', { toolCallId: 'a', name: 'get_portfolio', result: PORTFOLIO }),
        msg(3, 'tool', { toolCallId: 'b', name: 'get_quotes', result: QUOTES }),
      )
      const res = await GET(new Request('http://localhost'), params(ID))
      const body = await res.text()
      expect(JSON.parse(body).messages).toEqual([
        { id: 'm1', role: 'assistant', text: 'Así viene.', data: [{ kind: 'quotes', source: 'Yahoo Finance', items: [QUOTE_ITEM] }] },
      ])
      expect(body).not.toContain('user_id')
      expect(body).not.toContain('total_market_value')
    })

    it('keeps an assistant message that has only data (no text, no proposal) and has no data key when there is none', async () => {
      tables.ai_messages.push(
        msg(1, 'assistant', { text: '', toolCalls: [{ id: 'b', name: 'get_quotes', input: {} }] }),
        msg(2, 'tool', { toolCallId: 'b', name: 'get_quotes', result: QUOTES }),
        msg(3, 'assistant', { text: 'Ok' }),
      )
      const messages = await get()
      expect(messages).toEqual([{ id: 'm1', role: 'assistant', text: '', data: [{ kind: 'quotes', source: 'Yahoo Finance', items: [QUOTE_ITEM] }] }, { id: 'm3', role: 'assistant', text: 'Ok' }])
      expect(messages[1]).not.toHaveProperty('data')
    })

    it('puts data and proposals side by side on the same message', async () => {
      tables.ai_messages.push(
        msg(1, 'assistant', { text: 'Armo la alerta.', toolCalls: [{ id: 'b', name: 'get_quotes', input: {} }, { id: 'p1', name: 'propose_price_alert', input: {} }] }),
        msg(2, 'tool', { toolCallId: 'b', name: 'get_quotes', result: QUOTES }),
        msg(3, 'tool', { toolCallId: 'p1', name: 'propose_price_alert', result: { valid: true, alert: ALERT }, proposal: { status: 'pending' } }),
      )
      expect(await get()).toEqual([{ id: 'm1', role: 'assistant', text: 'Armo la alerta.', data: [{ kind: 'quotes', source: 'Yahoo Finance', items: [QUOTE_ITEM] }], proposals: [{ proposalId: 'm3', alert: ALERT, status: 'pending' }] }])
    })

    it('pairs a repeated provider tool-call id with the latest assistant message that made the call', async () => {
      tables.ai_messages.push(
        msg(1, 'assistant', { text: 'Una', toolCalls: [{ id: 'call_0', name: 'get_quotes', input: {} }] }),
        msg(2, 'tool', { toolCallId: 'call_0', name: 'get_quotes', result: QUOTES }),
        msg(3, 'assistant', { text: 'Otra', toolCalls: [{ id: 'call_0', name: 'get_quotes', input: {} }] }),
        msg(4, 'tool', { toolCallId: 'call_0', name: 'get_quotes', result: [{ ticker: 'AAPL', price: 200, change_pct: -1 }] }),
      )
      const messages = await get()
      expect(messages.map((m: Row) => (m.data as { items: { ticker: string }[] }[])[0].items[0].ticker)).toEqual(['GGAL', 'AAPL'])
    })

    it.each([
      ['an error result', { error: 'No pude leer ese dato.' }],
      ['an empty list', []],
      ['a legacy row with no result', undefined],
      ['an unrelated blob', { secret: 'PORTFOLIO-BLOB' }],
    ])('skips a tool row with %s without errors', async (_n, result) => {
      tables.ai_messages.push(
        msg(1, 'assistant', { text: 'x', toolCalls: [{ id: 'b', name: 'get_quotes', input: {} }, { id: 'c', name: 'get_portfolio', input: {} }] }),
        msg(2, 'tool', { toolCallId: 'b', name: 'get_quotes', result }),
        msg(3, 'tool', { toolCallId: 'c', name: 'get_portfolio', result }),
      )
      const res = await GET(new Request('http://localhost'), params(ID))
      expect(res.status).toBe(200)
      expect((await res.json()).messages).toEqual([{ id: 'm1', role: 'assistant', text: 'x' }])
    })

    it('ignores data tool rows with no matching call, with no name, or from another tool', async () => {
      tables.ai_messages.push(
        msg(1, 'assistant', { text: 'x', toolCalls: [{ id: 'b', name: 'get_transactions', input: {} }] }),
        msg(2, 'tool', { toolCallId: 'zz', name: 'get_quotes', result: QUOTES }),
        msg(3, 'tool', { toolCallId: 'b', result: QUOTES }),
        msg(4, 'tool', { toolCallId: 'b', name: 'get_transactions', result: QUOTES }),
      )
      expect(await get()).toEqual([{ id: 'm1', role: 'assistant', text: 'x' }])
    })
  })

  it('tolerates malformed rows: unreadable ones are dropped rather than shown as empty bubbles', async () => {
    tables.ai_messages.push(msg(1, 'user', null), msg(2, 'assistant', { text: 5 }), msg(3, 'tool', { toolCallId: 'zz', proposal: { status: 'pending' } }), msg(4, 'system', { text: 'x' }))
    const res = await GET(new Request('http://localhost'), params(ID))
    expect(res.status).toBe(200)
    expect((await res.json()).messages).toEqual([])
  })

  it('never carries tool results other than the proposed alert, nor any key material', async () => {
    tables.ai_messages.push(
      msg(1, 'assistant', { text: 'x', toolCalls: [{ id: 'q1', name: 'get_portfolio', input: {} }] }),
      msg(2, 'tool', { toolCallId: 'q1', name: 'get_portfolio', result: { secret: 'PORTFOLIO-BLOB' } }),
    )
    const text = await (await GET(new Request('http://localhost'), params(ID))).text()
    expect(text).not.toContain('PORTFOLIO-BLOB')
    expect(text).not.toContain('api_key')
  })

  it('a database failure is a generic 500', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {})
    dbError = { message: 'relation "ai_chats" does not exist' }
    const res = await GET(new Request('http://localhost'), params(ID))
    expect(res.status).toBe(500)
    expect(await res.text()).not.toContain('relation')
  })
})

describe('DELETE /api/ai/chats/[id]', () => {
  it('deletes the caller\'s chat by id and user and answers 204 with no body; messages cascade in the database', async () => {
    tables.ai_chats.push({ id: OTHER, user_id: 'u1', title: 'Otro', updated_at: 'x' })
    const res = await DELETE(new Request('http://localhost'), params(ID))
    expect(res.status).toBe(204)
    expect(await res.text()).toBe('')
    expect(tables.ai_chats.map(c => c.id)).toEqual([OTHER])
    expect(ops[0]).toMatchObject({ table: 'ai_chats', op: 'delete', filters: [['id', ID], ['user_id', 'u1']] })
  })

  it('a database failure is a generic 500', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {})
    dbError = { message: 'down' }
    expect((await DELETE(new Request('http://localhost'), params(ID))).status).toBe(500)
  })
})
