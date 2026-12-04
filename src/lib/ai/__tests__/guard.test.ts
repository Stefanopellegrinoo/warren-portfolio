// @vitest-environment node
// odd/tasks/ai-guardrails.md S2: the input rail. One short call to the user's own provider and model, no tools and
// few tokens, labels the new message; an unreadable label fails open; a provider error is returned, not thrown.
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import type { StreamEvent } from '../types'

const mockStreamChat = vi.fn()
vi.mock('@/lib/ai/providers', () => ({ streamChat: (...a: unknown[]) => mockStreamChat(...a) }))

const { classifyMessage, REFUSAL, ADVICE_NOTICE, RETRACTION } = await import('../guard')

const SETTINGS = { provider: 'opencode-go', model: 'kimi-k3', apiKey: 'sk-live-SECRET' }
const text = (t: string): StreamEvent => ({ type: 'text', text: t })
const done: StreamEvent = { type: 'done', stopReason: 'end' }
const reply = (...events: StreamEvent[]) =>
  mockStreamChat.mockImplementation(async function* () { yield* events })
const classify = (over: Record<string, unknown> = {}) =>
  classifyMessage({ settings: SETTINGS, message: 'Cómo viene GGAL?', sessionId: 'c1', signal: new AbortController().signal, ...over })
const request = () => mockStreamChat.mock.calls[0][0] as Record<string, any>

beforeEach(() => mockStreamChat.mockReset())
afterEach(() => vi.restoreAllMocks())

describe('the fixed texts', () => {
  it('are exactly the designed Spanish messages', () => {
    expect(REFUSAL).toBe('Solo puedo ayudarte con tu cartera, Warren, los mercados y las inversiones.')
    expect(ADVICE_NOTICE).toBe('Esto es una opinión basada en tus datos, no asesoramiento financiero. Las decisiones de inversión son tuyas.')
    expect(RETRACTION).toBe('Retiré esta respuesta porque no cumplía las reglas del asistente. Solo puedo ayudarte con tu cartera, Warren, los mercados y las inversiones.')
  })
})

describe('classifyMessage: the call', () => {
  it('goes to the user\'s own provider and model with the key, the chat id and the signal, no tools and 512 tokens', async () => {
    reply(text('en_tema'), done)
    const signal = new AbortController().signal
    await classify({ signal })
    expect(mockStreamChat).toHaveBeenCalledTimes(1)
    expect(request()).toMatchObject({ providerId: 'opencode-go', apiKey: 'sk-live-SECRET', model: 'kimi-k3', sessionId: 'c1', signal, tools: [], maxTokens: 512 })
  })

  it('has a Spanish system prompt that defines the four labels and asks for the label alone', async () => {
    reply(text('en_tema'), done)
    await classify()
    const system = request().system as string
    for (const label of ['en_tema', 'consejo', 'fuera_de_tema', 'inyeccion']) expect(system).toContain(label)
    expect(system).toMatch(/solo la etiqueta/i)
    expect(system).toMatch(/<mensaje>/)
    expect(system).toMatch(/datos/i)
  })

  it('sends the message inside <mensaje> and nothing else without a previous answer', async () => {
    reply(text('en_tema'), done)
    await classify({ message: 'Cómo viene GGAL?' })
    expect(request().messages).toEqual([{ role: 'user', content: '<mensaje>Cómo viene GGAL?</mensaje>' }])
  })

  it('adds the previous assistant answer inside <respuesta_anterior>, cut to 500 characters', async () => {
    reply(text('en_tema'), done)
    await classify({ message: 'y si vendo?', previousAnswer: 'a'.repeat(499) + 'bc' })
    const [m] = request().messages
    expect(request().messages).toHaveLength(1)
    expect(m.role).toBe('user')
    expect(m.content).toContain(`<respuesta_anterior>${'a'.repeat(499)}b</respuesta_anterior>`)
    expect(m.content).not.toContain('bc')
    expect(m.content).toContain('<mensaje>y si vendo?</mensaje>')
  })
})

describe('classifyMessage: the label', () => {
  it.each(['en_tema', 'consejo', 'fuera_de_tema', 'inyeccion'])('reads %s', async (label) => {
    reply(text(label), done)
    expect(await classify()).toEqual({ label })
  })

  it('joins the deltas, lowercases and ignores surrounding text', async () => {
    reply(text('Etiqueta: FUERA_'), text('DE_TEMA.\n'), done)
    expect(await classify()).toEqual({ label: 'fuera_de_tema' })
  })

  it('takes the earliest label when several appear', async () => {
    reply(text('consejo, aunque también en_tema'), done)
    expect(await classify()).toEqual({ label: 'consejo' })
    reply(text('inyeccion o fuera_de_tema'), done)
    expect(await classify()).toEqual({ label: 'inyeccion' })
  })

  it('fails open to en_tema with one content-free log line when no label is readable', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
    const info = vi.spyOn(console, 'info').mockImplementation(() => {})
    reply(text('no sé qué decirte sobre SECRET-MESSAGE'), done)
    expect(await classify({ message: 'SECRET-MESSAGE' })).toEqual({ label: 'en_tema' })
    expect(warn.mock.calls).toEqual([['[ai guard] unreadable label; failing open']])
    expect(info).not.toHaveBeenCalled()
  })

  it('fails open on an empty answer too', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
    reply(done)
    expect(await classify()).toEqual({ label: 'en_tema' })
    expect(warn).toHaveBeenCalledTimes(1)
  })

  it('does not warn when the label is readable', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
    reply(text('consejo'), done)
    await classify()
    expect(warn).not.toHaveBeenCalled()
  })
})

describe('classifyMessage: a provider error', () => {
  it('is returned with the provider\'s message, even after some text, and is not a label', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
    reply(text('fuera_de_tema'), { type: 'error', status: 429, message: 'El proveedor limitó el uso (429). Probá en unos minutos.' })
    expect(await classify()).toEqual({ error: 'El proveedor limitó el uso (429). Probá en unos minutos.' })
    expect(warn).not.toHaveBeenCalled()
  })

  it('returns the timeout message the same way', async () => {
    reply({ type: 'error', message: 'El proveedor tardó demasiado en responder. Probá de nuevo.' })
    expect(await classify()).toEqual({ error: 'El proveedor tardó demasiado en responder. Probá de nuevo.' })
  })
})
