// @vitest-environment node
// odd/tasks/ai-assistant.md S1: without AI_KEY_ENCRYPTION_KEY every assistant endpoint answers 503
// `El asistente no está configurado.` and touches no table.
import { describe, it, expect, vi } from 'vitest'
import { NextRequest } from 'next/server'

delete process.env.AI_KEY_ENCRYPTION_KEY
const touched: string[] = []
const db = { from: (t: string) => { touched.push(t); throw new Error('db touched') } }
vi.mock('@/lib/api-auth', () => ({ requireUser: async () => ({ supabase: db, user: { id: 'u1' } }), isAuthFailure: (r: object) => 'error' in r }))
vi.mock('@/lib/supabase-server', () => ({ createServiceClient: () => db }))
vi.mock('@/lib/rate-limit', async o => ({ ...(await o<typeof import('@/lib/rate-limit')>()), rateLimit: async () => true }))

const settings = await import('../settings/route')
const models = await import('../models/route')
const chat = await import('../chat/route')
const chats = await import('../chats/route')
const usage = await import('../usage/route')
const plan = await import('../plan/route')
const summary = await import('../summary/route')
const analysis = await import('../asset-analysis/route')
const profile = await import('../profile/route')
const notes = await import('../profile/notes/route')
const one = await import('../chats/[id]/route')
const proposal = await import('../chats/[id]/proposals/[proposalId]/route')

const CHAT = '3b241101-e2bb-4255-8caf-4136c566a962'
const req = (method: string, body?: unknown) =>
  new NextRequest('http://localhost/x', { method, ...(body ? { body: JSON.stringify(body), headers: { 'content-type': 'application/json' } } : {}) })

const cases: [string, () => Promise<Response>][] = [
  ['GET settings', () => settings.GET()],
  ['PUT settings', () => settings.PUT(req('PUT', { provider: 'anthropic', model: 'm', apiKey: 'k' }))],
  ['DELETE settings', () => settings.DELETE()],
  ['POST models', () => models.POST(req('POST', { provider: 'anthropic', apiKey: 'k' }))],
  ['POST chat', () => chat.POST(req('POST', { message: 'hola' }))],
  ['GET chats', () => chats.GET()],
  ['GET usage', () => usage.GET()],
  ['GET plan', () => plan.GET()],
  ['GET summary', () => summary.GET()],
  ['GET asset-analysis', () => analysis.GET(new NextRequest('http://localhost/x?ticker=MELI'))],
  ['POST asset-analysis', () => analysis.POST(req('POST', { ticker: 'MELI' }))],
  ['GET profile', () => profile.GET()],
  ['PUT profile', () => profile.PUT(req('PUT', { risk: 'baja' }))],
  ['DELETE profile', () => profile.DELETE()],
  ['PATCH profile notes', () => notes.PATCH(new NextRequest('http://localhost/x', { method: 'PATCH', body: JSON.stringify({ text: 'x' }), headers: { 'content-type': 'application/json' } }))],
  ['DELETE profile notes', () => notes.DELETE(new NextRequest('http://localhost/x?id=n1', { method: 'DELETE' }))],
  ['GET chat', () => one.GET(req('GET'), { params: { id: CHAT } })],
  ['DELETE chat', () => one.DELETE(req('DELETE'), { params: { id: CHAT } })],
  ['PATCH proposal', () => proposal.PATCH(req('PATCH', { status: 'created' }), { params: { id: CHAT, proposalId: 'p1' } })],
]

describe('assistant endpoints without AI_KEY_ENCRYPTION_KEY', () => {
  it.each(cases)('%s answers 503 and touches no table', async (_name, call) => {
    const res = await call()
    expect(res.status).toBe(503)
    expect(await res.json()).toEqual({ error: 'El asistente no está configurado.' })
    expect(touched).toEqual([])
  })
})
