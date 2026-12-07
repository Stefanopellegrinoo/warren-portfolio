// odd/tasks/ai-experience.md S18 (T10b): a note the model proposed for the investor profile is stored only by the user's click
// ("Recordar"), through PATCH /api/ai/profile/notes, after claiming the proposal like the alert card does.
import { describe, it, expect, vi, afterEach } from 'vitest'
import { createRoot } from 'react-dom/client'
import { act } from 'react-dom/test-utils'

const toast = vi.hoisted(() => ({ success: vi.fn(), error: vi.fn() }))
vi.mock('sonner', () => ({ toast }))
import NoteProposalCard from '../NoteProposalCard'

;(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true
afterEach(() => { vi.unstubAllGlobals(); document.body.innerHTML = ''; vi.clearAllMocks() })

const NOTE = { text: 'Necesito cobrar una renta todos los meses' }
const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status })
const flush = () => act(async () => { await new Promise(r => setTimeout(r, 0)) })
const PATCH_URL = '/api/ai/chats/c1/proposals/call_1'
const NOTES_URL = '/api/ai/profile/notes'
const NO_CONTENT = () => new Response(null, { status: 204 })

async function mount(status: 'pending' | 'created' | 'cancelled', handler: (url: string, init?: RequestInit) => Response, note: { text: string } = NOTE) {
  const calls: { url: string; method: string; body: unknown }[] = []
  vi.stubGlobal('fetch', vi.fn(async (url: string, init?: RequestInit) => {
    calls.push({ url, method: init?.method ?? 'GET', body: init?.body ? JSON.parse(String(init.body)) : undefined })
    return handler(url, init)
  }))
  const el = document.createElement('div')
  document.body.appendChild(el)
  const root = createRoot(el)
  await act(async () => { root.render(<NoteProposalCard chatId="c1" proposal={{ proposalId: 'call_1', note, status }} />) })
  const click = async (name: string) => {
    await act(async () => { [...el.querySelectorAll('button')].find(b => b.textContent === name)!.click() })
    await flush()
  }
  return { el, calls, click }
}
const buttons = (el: HTMLElement) => [...el.querySelectorAll('button')]
const enabled = (el: HTMLElement) => buttons(el).map(b => [b.textContent, !b.disabled])

describe('NoteProposalCard: pending', () => {
  it('asks "¿Querés que recuerde esto?", shows the note and offers "No" and "Recordar"; nothing is stored by itself', async () => {
    const { el, calls } = await mount('pending', () => json({}))
    expect(el.querySelector('header')!.textContent).toContain('¿Querés que recuerde esto?')
    expect(el.textContent).toContain(NOTE.text)
    expect(buttons(el).map(b => b.textContent)).toEqual(['No', 'Recordar'])
    expect(el.textContent).toContain('No se guarda nada hasta que confirmes.')
    await flush()
    expect(calls).toEqual([])
  })

  it('is a labelled group', async () => {
    const { el } = await mount('pending', () => json({}))
    const group = el.querySelector('[role="group"]')!
    expect(group.getAttribute('aria-label')).toBe('Propuesta de nota para tu perfil')
  })

  it('renders the note as text, never as markup', async () => {
    const { el } = await mount('pending', () => json({}), { text: '<img src=x onerror=alert(1)> **negrita**' })
    expect(el.querySelector('img')).toBeNull()
    expect(el.textContent).toContain('<img src=x onerror=alert(1)> **negrita**')
  })

  it('has touch targets of 44 px under 820 px', async () => {
    const { el } = await mount('pending', () => json({}))
    for (const b of buttons(el)) expect(b.className).toMatch(/max-\[819px\]:min-h-11|min-h-11/)
  })
})

describe('NoteProposalCard: "Recordar"', () => {
  it('claims the proposal (PATCH created), then stores the note (PATCH notes), and shows it stored with a link to the profile and a toast', async () => {
    const { el, calls, click } = await mount('pending', url => url === NOTES_URL ? json({ notes: [] }) : NO_CONTENT())
    await click('Recordar')
    expect(calls).toEqual([
      { url: PATCH_URL, method: 'PATCH', body: { status: 'created' } },
      { url: NOTES_URL, method: 'PATCH', body: { text: NOTE.text } },
    ])
    expect(el.querySelector('header')!.textContent).toContain('Anotado en tu perfil')
    expect(el.querySelector('a[href="/asistente?tab=perfil"]')?.textContent).toBe('Ver perfil')
    expect(buttons(el)).toHaveLength(0)
    expect(el.querySelector('[role="alert"]')).toBeNull()
    expect(toast.success).toHaveBeenCalledWith('Nota guardada en tu perfil')
  })

  it('disables both buttons while a request is in flight and says so', async () => {
    let release!: () => void
    const gate = new Promise<void>(r => { release = r })
    const { el, calls } = await mount('pending', () => NO_CONTENT())
    vi.stubGlobal('fetch', vi.fn(async (url: string, init?: RequestInit) => {
      calls.push({ url, method: init?.method ?? 'GET', body: undefined })
      await gate
      return url === NOTES_URL ? json({ notes: [] }) : NO_CONTENT()
    }))
    await act(async () => { buttons(el).find(b => b.textContent === 'Recordar')!.click() })
    expect(enabled(el)).toEqual([['No', false], ['Guardando', false]])
    expect(el.querySelector('section')!.getAttribute('aria-busy')).toBe('true')
    await act(async () => { release(); await new Promise(r => setTimeout(r, 0)) })
    await flush()
    expect(el.textContent).toContain('Anotado en tu perfil')
  })

  it('a claim 409 stores nothing, shows the message and leaves no buttons (resolved elsewhere)', async () => {
    const { el, calls, click } = await mount('pending', () => json({ error: 'Esa propuesta ya se resolvió.' }, 409))
    await click('Recordar')
    expect(calls).toEqual([{ url: PATCH_URL, method: 'PATCH', body: { status: 'created' } }])
    expect(el.querySelector('[role="alert"]')?.textContent).toBe('Esa propuesta ya se resolvió.')
    expect(buttons(el)).toHaveLength(0)
    expect(toast.success).not.toHaveBeenCalled()
  })

  it('a claim error shows it, stores nothing and stays pending', async () => {
    const { el, calls, click } = await mount('pending', () => json({ error: 'Algo falló' }, 500))
    await click('Recordar')
    expect(calls.map(c => c.url)).toEqual([PATCH_URL])
    expect(el.querySelector('[role="alert"]')?.textContent).toBe('Algo falló')
    expect(enabled(el)).toEqual([['No', true], ['Recordar', true]])
  })

  it('a claim network failure shows the generic message and stays pending', async () => {
    const { el, click } = await mount('pending', () => { throw new Error('offline') })
    await click('Recordar')
    expect(el.querySelector('[role="alert"]')?.textContent).toBe('No se pudo guardar la nota.')
    expect(enabled(el)).toEqual([['No', true], ['Recordar', true]])
  })

  // The notes route answered 4xx (20 notes already, a bad text): nothing was stored, so the claim is reverted.
  it.each([[409, 'Ya tenés 20 notas. Borrá alguna para sumar otra.'], [400, 'La nota debe tener entre 1 y 200 caracteres.'], [429, 'Hiciste demasiados pedidos seguidos. Esperá un minuto y probá de nuevo.']])(
    'a notes %i shows the reason, reverts the claim with PATCH pending and re-enables the buttons', async (status, error) => {
      const { el, calls, click } = await mount('pending', url => url === NOTES_URL ? json({ error }, status) : NO_CONTENT())
      await click('Recordar')
      expect(calls).toEqual([
        { url: PATCH_URL, method: 'PATCH', body: { status: 'created' } },
        { url: NOTES_URL, method: 'PATCH', body: { text: NOTE.text } },
        { url: PATCH_URL, method: 'PATCH', body: { status: 'pending' } },
      ])
      expect(el.querySelector('[role="alert"]')?.textContent).toBe(error)
      expect(enabled(el)).toEqual([['No', true], ['Recordar', true]])
      expect(toast.success).not.toHaveBeenCalled()
    })

  // A 5xx or a lost response may hide a stored note: never re-arm the buttons (a second click would store it twice).
  const UNKNOWN = 'No pude confirmar si la nota se guardó. Revisá tu perfil antes de pedirla de nuevo.'
  it.each([
    ['a notes 500', () => json({ error: 'No se pudo completar la operación' }, 500)],
    ['a notes fetch that throws', () => { throw new Error('offline') }],
  ])('%s keeps the proposal claimed, without buttons, says the outcome is unknown and does not revert', async (_n, notes) => {
    const { el, calls, click } = await mount('pending', url => url === NOTES_URL ? notes() : NO_CONTENT())
    await click('Recordar')
    expect(calls.map(c => `${c.method} ${c.url}`)).toEqual([`PATCH ${PATCH_URL}`, `PATCH ${NOTES_URL}`])
    expect(el.querySelector('[role="alert"]')?.textContent).toBe(UNKNOWN)
    expect(buttons(el)).toHaveLength(0)
    expect(toast.success).not.toHaveBeenCalled()
  })

  it('a rejected note whose revert fails keeps the buttons and the error', async () => {
    const { el, calls, click } = await mount('pending', (url, init) => {
      if (url === NOTES_URL) return json({ error: 'Ya tenés 20 notas. Borrá alguna para sumar otra.' }, 409)
      return (JSON.parse(String(init?.body)) as { status: string }).status === 'created' ? NO_CONTENT() : json({ error: 'down' }, 500)
    })
    await click('Recordar')
    expect(calls.map(c => c.method)).toEqual(['PATCH', 'PATCH', 'PATCH'])
    expect(el.querySelector('[role="alert"]')?.textContent).toBe('Ya tenés 20 notas. Borrá alguna para sumar otra.')
    expect(enabled(el)).toEqual([['No', true], ['Recordar', true]])
  })
})

describe('NoteProposalCard: "No" and reopened states', () => {
  it('"No" PATCHes cancelled, stores nothing and says it will not be remembered', async () => {
    const { el, calls, click } = await mount('pending', () => NO_CONTENT())
    await click('No')
    expect(calls).toEqual([{ url: PATCH_URL, method: 'PATCH', body: { status: 'cancelled' } }])
    expect(el.textContent).toContain('No lo voy a recordar.')
    expect(buttons(el)).toHaveLength(0)
  })

  it('"No" that fails shows the error and keeps the buttons', async () => {
    const { el, click } = await mount('pending', () => json({ error: 'Algo falló' }, 500))
    await click('No')
    expect(el.querySelector('[role="alert"]')?.textContent).toBe('Algo falló')
    expect(enabled(el)).toEqual([['No', true], ['Recordar', true]])
  })

  it.each([['created', 'Anotado en tu perfil'], ['cancelled', 'No lo voy a recordar.']] as const)('a reopened %s proposal shows its final state, no buttons and no request', async (status, text) => {
    const { el, calls } = await mount(status, () => json({}))
    expect(el.textContent).toContain(text)
    expect(el.textContent).toContain(NOTE.text)
    expect(buttons(el)).toHaveLength(0)
    expect(calls).toEqual([])
  })
})
