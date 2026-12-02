import { describe, it, expect } from 'vitest'
import { createSseParser } from '../sse'

describe('createSseParser', () => {
  it('returns one event per data: line block', () => {
    const p = createSseParser()
    expect(p.push('data: {"type":"text","text":"Hola"}\n\ndata: {"type":"done"}\n\n')).toEqual([
      { type: 'text', text: 'Hola' },
      { type: 'done' },
    ])
  })

  it('joins an event split across chunks, even inside the JSON or the blank line', () => {
    const p = createSseParser()
    expect(p.push('data: {"type":"te')).toEqual([])
    expect(p.push('xt","text":"Ho')).toEqual([])
    expect(p.push('la"}\n')).toEqual([])
    expect(p.push('\ndata: {"type":"done"}\n')).toEqual([{ type: 'text', text: 'Hola' }])
    expect(p.push('\n')).toEqual([{ type: 'done' }])
  })

  it('accepts CRLF line endings', () => {
    const p = createSseParser()
    expect(p.push('data: {"type":"done"}\r\n\r\n')).toEqual([{ type: 'done' }])
  })

  it('skips comments, other fields and events whose data is not JSON', () => {
    const p = createSseParser()
    expect(p.push(': keep-alive\n\nevent: x\ndata: not json\n\ndata: {"type":"done"}\n\n')).toEqual([{ type: 'done' }])
  })

  it('keeps multibyte text intact when the bytes arrive split', () => {
    const p = createSseParser()
    const bytes = new TextEncoder().encode('data: {"type":"text","text":"cartera € ñ"}\n\n')
    const cut = bytes.indexOf(0xe2) + 1 // inside the 3 bytes of "€"
    expect(p.push(bytes.slice(0, cut))).toEqual([])
    expect(p.push(bytes.slice(cut))).toEqual([{ type: 'text', text: 'cartera € ñ' }])
  })
})
