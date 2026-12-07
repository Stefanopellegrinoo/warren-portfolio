// odd/tasks/ai-experience.md S18, S19 (T10b): the "Perfil" tab of /asistente: the investor profile, the recommendation level
// and the notes the assistant proposed. The AI notice comes first, every field is labelled, nothing leaves until "Guardar".
import { describe, it, expect, vi, afterEach } from 'vitest'
import { createRoot } from 'react-dom/client'
import { act } from 'react-dom/test-utils'

const nav = vi.hoisted(() => ({ query: new URLSearchParams(), replace: vi.fn() }))
vi.mock('next/navigation', () => ({
  usePathname: () => '/asistente',
  useSearchParams: () => nav.query,
  useRouter: () => ({ push: vi.fn(), replace: nav.replace, refresh: vi.fn() }),
}))
const toast = vi.hoisted(() => ({ success: vi.fn(), error: vi.fn() }))
vi.mock('sonner', () => ({ toast }))
import AssistantSettingsPage from '../page'
import ProfileTab from '../ProfileTab'

;(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true
afterEach(() => { vi.unstubAllGlobals(); document.body.innerHTML = ''; nav.query = new URLSearchParams(); nav.replace.mockReset(); vi.clearAllMocks() })

const NOTICE = 'Esto lo lee tu asistente de IA para adaptar sus respuestas. Una IA puede equivocarse: no es asesoramiento financiero y las decisiones son tuyas. Se guarda en tu cuenta y lo podés borrar cuando quieras.'
const RISK_QUESTION = 'Si tu cartera cae 20% en un mes, ¿qué hacés?'
const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status })
const flush = () => act(async () => { await new Promise(r => setTimeout(r, 0)) })
const PROFILE = {
  objective: 'renta', horizon: '5+', risk: 'baja', experience: 'principiante', currency: 'USD', freeText: 'Me jubilo en 2035.', recommendationLevel: 'perfil',
  notes: [{ id: 'n1', text: 'Necesito cobrar una renta', createdAt: '2026-12-07T10:00:00Z' }, { id: 'n2', text: 'Evito la cripto', createdAt: '2026-12-07T11:00:00Z' }], updatedAt: '2026-12-07T10:00:00Z',
}

type Handler = (url: string, init?: RequestInit) => Response | Promise<Response>
interface Call { url: string; method: string; body: unknown }

async function mount(handler: Handler, props: { active?: boolean } = {}) {
  const calls: Call[] = []
  vi.stubGlobal('fetch', vi.fn(async (url: string, init?: RequestInit) => {
    calls.push({ url, method: init?.method ?? 'GET', body: init?.body ? JSON.parse(String(init.body)) : undefined })
    return handler(url, init)
  }))
  const el = document.createElement('div')
  document.body.appendChild(el)
  const root = createRoot(el)
  await act(async () => { root.render(<ProfileTab {...props} />) })
  await flush()
  const button = (name: string) => [...el.querySelectorAll('button')].find(b => (b.getAttribute('aria-label') ?? b.textContent) === name)
  const click = async (name: string) => { await act(async () => { button(name)!.click() }); await flush() }
  const radio = (name: string, value: string) => el.querySelector<HTMLInputElement>(`input[type="radio"][name="${name}"][value="${value}"]`)!
  const pick = async (name: string, value: string) => { await act(async () => { radio(name, value).click() }) }
  const setValue = async (selector: string, value: string) => {
    const node = el.querySelector<HTMLInputElement | HTMLTextAreaElement>(selector)!
    const proto = node instanceof HTMLTextAreaElement ? HTMLTextAreaElement.prototype : HTMLInputElement.prototype
    await act(async () => { Object.getOwnPropertyDescriptor(proto, 'value')!.set!.call(node, value); node.dispatchEvent(new Event('input', { bubbles: true })) })
  }
  const save = async () => { await act(async () => { el.querySelector('form')!.requestSubmit() }); await flush() }
  return { el, calls, button, click, radio, pick, setValue, save }
}
const withProfile = (profile: unknown = PROFILE, extra?: Handler): Handler => (url, init) => {
  if (url === '/api/ai/profile' && (!init?.method || init.method === 'GET')) return json({ profile })
  return extra ? extra(url, init) : (() => { throw new Error(`unexpected fetch ${url}`) })()
}
const FORM = { objective: 'renta', horizon: '5+', risk: 'baja', experience: 'principiante', currency: 'USD', freeText: 'Me jubilo en 2035.', recommendationLevel: 'perfil' }
const EMPTY_FORM = { objective: null, horizon: null, risk: null, experience: null, currency: null, freeText: '', recommendationLevel: 'opinion' }

describe('the AI notice', () => {
  it('is the exact text of the design, the first thing in the tab, before any field', async () => {
    const { el } = await mount(withProfile(null))
    const notice = el.querySelector('[data-ai-notice]')!
    expect(notice.textContent).toContain(NOTICE)
    expect(el.firstElementChild!.contains(notice)).toBe(true)
    expect(notice.compareDocumentPosition(el.querySelector('form')!) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy()
    expect(notice.compareDocumentPosition(el.querySelector('fieldset')!) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy()
  })

  it('shows before the profile has loaded, and while it failed to load', async () => {
    const pending = await mount(() => new Promise<Response>(() => {}))
    expect(pending.el.querySelector('[data-ai-notice]')!.textContent).toContain(NOTICE)
    document.body.innerHTML = ''
    const failed = await mount(() => json({ error: 'Falló' }, 500))
    expect(failed.el.querySelector('[data-ai-notice]')!.textContent).toContain(NOTICE)
  })
})

describe('loading and errors', () => {
  it('shows a loading skeleton while the profile loads', async () => {
    const { el } = await mount(() => new Promise<Response>(() => {}))
    expect(el.querySelector('[role="status"][aria-label="Cargando el perfil"]')).not.toBeNull()
    expect(el.querySelector('form')).toBeNull()
  })

  it('shows the error with Reintentar, and a retry loads the form', async () => {
    let n = 0
    const { el, calls, click } = await mount(() => (++n === 1 ? json({ error: 'Falló la consulta' }, 500) : json({ profile: null })))
    expect(el.querySelector('[role="alert"]')!.textContent).toContain('Falló la consulta')
    await click('Reintentar')
    expect(calls.filter(c => c.url === '/api/ai/profile')).toHaveLength(2)
    expect(el.querySelector('[role="alert"]')).toBeNull()
    expect(el.querySelector('form')).not.toBeNull()
  })

  it('shows the not-configured message on 503 and no form', async () => {
    const { el } = await mount(() => json({ error: 'x' }, 503))
    expect(el.querySelector('[role="alert"]')!.textContent).toContain('El asistente no está configurado en este servidor.')
    expect(el.querySelector('form')).toBeNull()
  })

  it('does not ask for anything until the tab is shown (active=false), then asks once', async () => {
    const calls: string[] = []
    vi.stubGlobal('fetch', vi.fn(async (url: string) => { calls.push(url); return json({ profile: null }) }))
    const el = document.createElement('div')
    document.body.appendChild(el)
    const root = createRoot(el)
    await act(async () => { root.render(<ProfileTab active={false} />) })
    await flush()
    expect(calls).toEqual([])
    await act(async () => { root.render(<ProfileTab active />) })
    await flush()
    await act(async () => { root.render(<ProfileTab active={false} />) })
    await act(async () => { root.render(<ProfileTab active />) })
    await flush()
    expect(calls).toEqual(['/api/ai/profile'])
  })
})

describe('the form', () => {
  it('without a profile every choice is empty and the level is "Con aviso" (the default)', async () => {
    const { el, radio } = await mount(withProfile(null))
    for (const name of ['ai-objective', 'ai-horizon', 'ai-risk', 'ai-experience', 'ai-currency']) {
      expect(el.querySelectorAll(`input[name="${name}"]:checked`)).toHaveLength(0)
    }
    expect(radio('ai-level', 'opinion').checked).toBe(true)
    expect(el.querySelector<HTMLTextAreaElement>('#ai-free-text')!.value).toBe('')
    expect([...el.querySelectorAll('button')].some(b => b.textContent === 'Borrar perfil')).toBe(false)
  })

  it('loads the saved profile into the form', async () => {
    const { el, radio } = await mount(withProfile())
    expect(radio('ai-objective', 'renta').checked).toBe(true)
    expect(radio('ai-horizon', '5+').checked).toBe(true)
    expect(radio('ai-risk', 'baja').checked).toBe(true)
    expect(radio('ai-experience', 'principiante').checked).toBe(true)
    expect(radio('ai-currency', 'USD').checked).toBe(true)
    expect(radio('ai-level', 'perfil').checked).toBe(true)
    expect(el.querySelector<HTMLTextAreaElement>('#ai-free-text')!.value).toBe('Me jubilo en 2035.')
  })

  it('every group is a fieldset with a legend and native radios sharing a name (arrow keys move inside it); the risk legend is the question', async () => {
    const { el } = await mount(withProfile(null))
    const legends = [...el.querySelectorAll('fieldset > legend')].map(l => l.textContent)
    expect(legends).toEqual(expect.arrayContaining(['Objetivo', 'Plazo', RISK_QUESTION, 'Experiencia como inversor', 'Moneda en la que pensás', 'Cuánta recomendación querés']))
    for (const fs of el.querySelectorAll('fieldset')) {
      const radios = [...fs.querySelectorAll<HTMLInputElement>('input[type="radio"]')]
      expect(radios.length).toBeGreaterThanOrEqual(2)
      expect(new Set(radios.map(r => r.name)).size).toBe(1)
      for (const r of radios) expect(r.getAttribute('tabindex')).not.toBe('-1')
    }
    expect([...el.querySelectorAll('input[name="ai-risk"]')].map(r => (r as HTMLInputElement).value)).toEqual(['baja', 'media', 'alta'])
    expect(el.querySelector('fieldset[aria-describedby]')).toBeNull()
  })

  it('every control has an accessible name: radios by their option, the text by its label', async () => {
    const { el } = await mount(withProfile(null))
    for (const input of el.querySelectorAll<HTMLInputElement>('input[type="radio"]')) expect(input.closest('label')!.textContent!.trim().length).toBeGreaterThan(0)
    expect(el.querySelector('label[for="ai-free-text"]')!.textContent).toBe('Algo más que quieras que sepa')
    expect(el.querySelector('#ai-free-text')!.tagName).toBe('TEXTAREA')
  })

  it('names the risk answers as what the user would do', async () => {
    const { el } = await mount(withProfile(null))
    const labels = [...el.querySelectorAll('input[name="ai-risk"]')].map(r => (r as HTMLInputElement).closest('label')!.textContent)
    expect(labels).toEqual(['Vendo para no perder más', 'Espero y no toco nada', 'Compro más aprovechando el precio'])
  })

  it('explains each recommendation level in one line', async () => {
    const { el } = await mount(withProfile(null))
    const levels = [...el.querySelectorAll('input[name="ai-level"]')].map(r => (r as HTMLInputElement).closest('label')!.textContent)
    expect(levels).toEqual([
      'Solo datosTe explica y compara con tus datos, sin opinar si conviene comprar, vender o mantener.',
      'Con avisoPor defectoSi le pedís una opinión, la da con tus datos y sus riesgos, y le suma un aviso.',
      'Según mi perfilAdemás dice si algo encaja con tu perfil y qué podría considerar alguien como vos, con sus riesgos y el aviso.',
    ])
  })

  it('the free text stops at 500 characters and shows a counter near the limit', async () => {
    const { el, setValue } = await mount(withProfile(null))
    expect(el.querySelector<HTMLTextAreaElement>('#ai-free-text')!.maxLength).toBe(500)
    expect(el.querySelector('#ai-free-text-count')).toBeNull()
    await setValue('#ai-free-text', 'x'.repeat(460))
    expect(el.querySelector('#ai-free-text-count')!.textContent).toBe('460/500')
  })

  it('a choice can be taken back with "Quitar" (the profile has no required field)', async () => {
    const { el, radio, click, save, calls } = await mount(withProfile(null, () => json({ profile: PROFILE })))
    await click('Quitar objetivo').catch(() => {}) // nothing chosen yet: no such button
    expect(el.querySelector('button[aria-label="Quitar objetivo"]')).toBeNull()
    await act(async () => { radio('ai-objective', 'ahorro').click() })
    expect(el.querySelector('button[aria-label="Quitar objetivo"]')).not.toBeNull()
    await click('Quitar objetivo')
    expect(radio('ai-objective', 'ahorro').checked).toBe(false)
    await save()
    expect(calls.find(c => c.method === 'PUT')!.body).toMatchObject({ objective: null })
  })
})

describe('saving', () => {
  it('Guardar sends the whole form once, shows a toast and "Sin cambios pendientes"', async () => {
    const { el, calls, pick, setValue, save } = await mount(withProfile(null, (url, init) => init?.method === 'PUT' ? json({ profile: { ...FORM, notes: [], updatedAt: 't' } }) : json({})))
    expect(el.textContent).toContain('Todavía no guardaste tu perfil')
    await pick('ai-objective', 'renta')
    await pick('ai-horizon', '5+')
    await pick('ai-risk', 'baja')
    await pick('ai-experience', 'principiante')
    await pick('ai-currency', 'USD')
    await pick('ai-level', 'perfil')
    await setValue('#ai-free-text', 'Me jubilo en 2035.')
    expect(el.textContent).toContain('Cambios sin guardar')
    await save()
    expect(calls.filter(c => c.method === 'PUT')).toEqual([{ url: '/api/ai/profile', method: 'PUT', body: FORM }])
    expect(toast.success).toHaveBeenCalledWith('Perfil guardado')
    expect(el.textContent).toContain('Sin cambios pendientes')
  })

  it('saving an untouched form sends the defaults: no choices, empty text, the opinion level', async () => {
    const { calls, save } = await mount(withProfile(null, () => json({ profile: { ...EMPTY_FORM, notes: [], updatedAt: 't' } })))
    await save()
    expect(calls.find(c => c.method === 'PUT')!.body).toEqual(EMPTY_FORM)
  })

  it('sends no notes: they are saved by their own list', async () => {
    const { calls, save, pick } = await mount(withProfile(PROFILE, () => json({ profile: PROFILE })))
    await pick('ai-risk', 'alta')
    await save()
    expect(JSON.stringify(calls.find(c => c.method === 'PUT')!.body)).not.toContain('notes')
  })

  it('disables the button while saving and enables it again after', async () => {
    let release!: () => void
    const gate = new Promise<void>(r => { release = r })
    const { el } = await mount(withProfile(null, async () => { await gate; return json({ profile: { ...EMPTY_FORM, notes: [], updatedAt: 't' } }) }))
    await act(async () => { el.querySelector('form')!.requestSubmit() })
    expect(el.querySelector<HTMLButtonElement>('button[type="submit"]')!.disabled).toBe(true)
    await act(async () => { release(); await new Promise(r => setTimeout(r, 0)) })
    await flush()
    expect(el.querySelector<HTMLButtonElement>('button[type="submit"]')!.disabled).toBe(false)
  })

  it('a failed save shows the server\'s reason and keeps what was typed', async () => {
    const { el, setValue, save } = await mount(withProfile(null, () => json({ error: 'El texto puede tener hasta 500 caracteres.' }, 400)))
    await setValue('#ai-free-text', 'algo')
    await save()
    expect(el.querySelector('[role="alert"]')!.textContent).toContain('El texto puede tener hasta 500 caracteres.')
    expect(el.querySelector<HTMLTextAreaElement>('#ai-free-text')!.value).toBe('algo')
    expect(toast.success).not.toHaveBeenCalled()
  })

  it('a 503 on save shows the not-configured message', async () => {
    const { el, save } = await mount(withProfile(null, () => json({ error: 'x' }, 503)))
    await save()
    expect(el.querySelector('[role="alert"]')!.textContent).toContain('El asistente no está configurado en este servidor.')
  })
})

describe('Borrar perfil', () => {
  it('asks inline, then deletes everything and returns to the empty form', async () => {
    const { el, calls, click } = await mount(withProfile(PROFILE, (url, init) => init?.method === 'DELETE' ? new Response(null, { status: 204 }) : json({})))
    await click('Borrar perfil')
    expect(el.querySelector('[role="group"]')!.textContent).toContain('¿Borrar tu perfil y tus notas?')
    expect(calls.filter(c => c.method === 'DELETE')).toEqual([])
    await click('Sí, borrar')
    expect(calls.filter(c => c.method === 'DELETE')).toEqual([{ url: '/api/ai/profile', method: 'DELETE', body: undefined }])
    expect(el.querySelectorAll('input[type="radio"][name="ai-risk"]:checked')).toHaveLength(0)
    expect(el.querySelector<HTMLInputElement>('input[name="ai-level"]:checked')!.value).toBe('opinion')
    expect(el.querySelector<HTMLTextAreaElement>('#ai-free-text')!.value).toBe('')
    expect(el.querySelectorAll('[data-note]')).toHaveLength(0)
    expect(toast.success).toHaveBeenCalledWith('Perfil borrado')
    expect([...el.querySelectorAll('button')].some(b => b.textContent === 'Borrar perfil')).toBe(false)
  })

  it('a failed delete keeps the profile and shows the reason', async () => {
    const { el, click } = await mount(withProfile(PROFILE, () => json({ error: 'No se pudo completar la operación' }, 500)))
    await click('Borrar perfil')
    await click('Sí, borrar')
    expect(el.querySelector('[role="alert"]')!.textContent).toContain('No se pudo completar la operación')
    expect(el.querySelector<HTMLInputElement>('input[name="ai-risk"]:checked')!.value).toBe('baja')
  })

  it('Cancelar changes nothing', async () => {
    const { el, calls, click } = await mount(withProfile(PROFILE))
    await click('Borrar perfil')
    await click('Cancelar')
    expect(calls.filter(c => c.method === 'DELETE')).toEqual([])
    expect([...el.querySelectorAll('button')].some(b => b.textContent === 'Borrar perfil')).toBe(true)
  })
})

describe('the notes', () => {
  const noteTexts = (el: HTMLElement) => [...el.querySelectorAll('[data-note] [data-note-text]')].map(n => n.textContent)

  it('lists the notes the assistant proposed, with how many of 20', async () => {
    const { el } = await mount(withProfile())
    expect(el.querySelector('#ai-notes-title')!.textContent).toContain('Notas')
    expect(noteTexts(el)).toEqual(['Necesito cobrar una renta', 'Evito la cripto'])
    expect(el.textContent).toContain('2 de 20')
  })

  it('says how a note gets here when there are none', async () => {
    const { el } = await mount(withProfile(null))
    expect(el.textContent).toContain('Todavía no hay notas. Cuando le cuentes algo duradero a tu asistente en el chat, te ofrece guardarlo acá.')
  })

  it('renders a note as text, never as markup', async () => {
    const { el } = await mount(withProfile({ ...PROFILE, notes: [{ id: 'n1', text: '<img src=x onerror=alert(1)>', createdAt: 't' }] }))
    expect(el.querySelector('[data-note] img')).toBeNull()
    expect(noteTexts(el)).toEqual(['<img src=x onerror=alert(1)>'])
  })

  it('edits a note: Editar opens a labelled field with its text, Guardar PATCHes {id, text} and the list shows the answer', async () => {
    const { el, calls, click, setValue } = await mount(withProfile(PROFILE, (url, init) => init?.method === 'PATCH'
      ? json({ notes: [{ id: 'n1', text: 'Necesito cobrar una renta mensual', createdAt: 't' }, PROFILE.notes[1]] }) : json({})))
    await click('Editar nota: Necesito cobrar una renta')
    const field = el.querySelector<HTMLInputElement>('[data-note] input')!
    expect(field.value).toBe('Necesito cobrar una renta')
    expect(field.maxLength).toBe(200)
    expect(el.querySelector(`label[for="${field.id}"]`)!.textContent).toBe('Editar nota')
    await setValue('[data-note] input', 'Necesito cobrar una renta mensual')
    await click('Guardar nota')
    expect(calls.filter(c => c.method === 'PATCH')).toEqual([{ url: '/api/ai/profile/notes', method: 'PATCH', body: { id: 'n1', text: 'Necesito cobrar una renta mensual' } }])
    expect(noteTexts(el)).toEqual(['Necesito cobrar una renta mensual', 'Evito la cripto'])
    expect(el.querySelector('[data-note] input')).toBeNull()
  })

  it('Cancelar leaves the note as it was and sends nothing', async () => {
    const { el, calls, click, setValue } = await mount(withProfile())
    await click('Editar nota: Evito la cripto')
    await setValue('[data-note] input', 'otra cosa')
    await click('Cancelar edición')
    expect(noteTexts(el)).toEqual(['Necesito cobrar una renta', 'Evito la cripto'])
    expect(calls.filter(c => c.method === 'PATCH')).toEqual([])
  })

  it('Enter in the field saves and Escape cancels', async () => {
    const { el, calls, click, setValue } = await mount(withProfile(PROFILE, (url, init) => init?.method === 'PATCH' ? json({ notes: [{ id: 'n1', text: 'Nueva', createdAt: 't' }, PROFILE.notes[1]] }) : json({})))
    await click('Editar nota: Necesito cobrar una renta')
    await setValue('[data-note] input', 'Nueva')
    await act(async () => { el.querySelector('[data-note] input')!.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true })) })
    await flush()
    expect(calls.filter(c => c.method === 'PATCH')).toHaveLength(1)
    await click('Editar nota: Evito la cripto')
    await act(async () => { el.querySelector('[data-note] input')!.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true })) })
    expect(el.querySelector('[data-note] input')).toBeNull()
  })

  it('an empty text cannot be saved and sends nothing', async () => {
    const { el, calls, click, setValue } = await mount(withProfile())
    await click('Editar nota: Evito la cripto')
    await setValue('[data-note] input', '   ')
    expect(el.querySelector<HTMLButtonElement>('button[aria-label="Guardar nota"]')!.disabled).toBe(true)
    expect(calls.filter(c => c.method === 'PATCH')).toEqual([])
  })

  it('a failed edit shows the reason next to the note and keeps the field open', async () => {
    const { el, click, setValue } = await mount(withProfile(PROFILE, () => json({ error: 'No encontramos esa nota.' }, 404)))
    await click('Editar nota: Evito la cripto')
    await setValue('[data-note] input', 'x')
    await click('Guardar nota')
    expect(el.querySelector('[data-note] [role="alert"]')!.textContent).toContain('No encontramos esa nota.')
    expect(el.querySelector('[data-note] input')).not.toBeNull()
  })

  it('deletes a note after an inline question: DELETE ?id= and the list shows what is left', async () => {
    const { el, calls, click } = await mount(withProfile(PROFILE, (url, init) => init?.method === 'DELETE' ? json({ notes: [PROFILE.notes[1]] }) : json({})))
    await click('Borrar nota: Necesito cobrar una renta')
    expect(el.querySelector('[data-note] [role="group"]')!.textContent).toContain('¿Borrar la nota?')
    expect(calls.filter(c => c.method === 'DELETE')).toEqual([])
    await click('Sí, borrar')
    expect(calls.filter(c => c.method === 'DELETE')).toEqual([{ url: '/api/ai/profile/notes?id=n1', method: 'DELETE', body: undefined }])
    expect(noteTexts(el)).toEqual(['Evito la cripto'])
  })

  it('a failed delete shows the reason and keeps the note', async () => {
    const { el, click } = await mount(withProfile(PROFILE, () => json({ error: 'No se pudo completar la operación' }, 500)))
    await click('Borrar nota: Evito la cripto')
    await click('Sí, borrar')
    expect(el.querySelector('[role="alert"]')!.textContent).toContain('No se pudo completar la operación')
    expect(noteTexts(el)).toEqual(['Necesito cobrar una renta', 'Evito la cripto'])
  })

  it('note buttons are 44 px under 820 px', async () => {
    const { el } = await mount(withProfile())
    for (const b of el.querySelectorAll<HTMLElement>('[data-note] button')) expect(b.className).toMatch(/max-\[819px\]:(min-h-11|h-11)/)
  })
})

describe('the Perfil tab on /asistente', () => {
  async function page() {
    const calls: string[] = []
    vi.stubGlobal('fetch', vi.fn(async (url: string) => {
      calls.push(url)
      if (url === '/api/ai/settings') return json({ providers: [{ id: 'anthropic', label: 'Claude (Anthropic)' }], settings: null })
      if (url === '/api/ai/profile') return json({ profile: null })
      throw new Error(`unexpected fetch ${url}`)
    }))
    const el = document.createElement('div')
    document.body.appendChild(el)
    const root = createRoot(el)
    await act(async () => { root.render(<AssistantSettingsPage />) })
    await flush()
    const tab = (name: string) => [...el.querySelectorAll<HTMLElement>('[role="tab"]')].find(t => t.textContent === name)!
    return { el, calls, tab }
  }

  it('is a tab between Configuración and Estadísticas, and loads nothing until it is shown', async () => {
    const { el, calls } = await page()
    expect([...el.querySelectorAll('[role="tab"]')].map(t => t.textContent)).toEqual(['Configuración', 'Perfil', 'Estadísticas'])
    expect(calls).not.toContain('/api/ai/profile')
  })

  it('?tab=perfil opens it with the notice first', async () => {
    nav.query = new URLSearchParams('tab=perfil')
    const { el, calls, tab } = await page()
    expect(tab('Perfil').getAttribute('aria-selected')).toBe('true')
    expect(calls.filter(c => c === '/api/ai/profile')).toHaveLength(1)
    expect(el.querySelector('[role="tabpanel"]:not([hidden]) [data-ai-notice]')!.textContent).toContain(NOTICE)
  })

  it('choosing it replaces the URL with ?tab=perfil, and keeps unsaved edits when going to another tab and back', async () => {
    const { el, tab } = await page()
    await act(async () => { tab('Perfil').click() }); await flush()
    expect(nav.replace).toHaveBeenLastCalledWith('/asistente?tab=perfil', { scroll: false })
    await act(async () => { el.querySelector<HTMLInputElement>('input[name="ai-risk"][value="alta"]')!.click() })
    await act(async () => { tab('Configuración').click() }); await flush()
    expect(nav.replace).toHaveBeenLastCalledWith('/asistente', { scroll: false })
    await act(async () => { tab('Perfil').click() }); await flush()
    expect(el.querySelector<HTMLInputElement>('input[name="ai-risk"][value="alta"]')!.checked).toBe(true)
  })
})
