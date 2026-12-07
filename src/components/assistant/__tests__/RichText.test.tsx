// odd/tasks/ai-experience.md T2b (S2): safe rich rendering of assistant answers.
import { describe, it, expect, afterEach } from 'vitest'
import { createRoot } from 'react-dom/client'
import { act } from 'react-dom/test-utils'
import RichText from '../RichText'

;(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true
afterEach(() => { document.body.innerHTML = '' })

function render(text: string): HTMLElement {
  const el = document.createElement('div')
  document.body.appendChild(el)
  act(() => { createRoot(el).render(<RichText text={text} />) })
  return el
}
const q = (el: HTMLElement, sel: string) => [...el.querySelectorAll(sel)]
const tones = (el: HTMLElement) => q(el, '.text-ok, .text-danger').map(n => `${n.className.includes('text-ok') ? 'ok' : 'danger'}:${n.textContent}`)

describe('RichText blocks', () => {
  it('splits paragraphs on blank lines and turns single newlines into line breaks', () => {
    const el = render('Primera línea\nsegunda línea\n\nOtro párrafo')
    const ps = q(el, 'p')
    expect(ps).toHaveLength(2)
    expect(ps[0].querySelectorAll('br')).toHaveLength(1)
    expect(ps[0].textContent).toBe('Primera líneasegunda línea')
    expect(ps[1].textContent).toBe('Otro párrafo')
  })

  it('renders bold, italic and code inline', () => {
    const el = render('Tenés **GGAL** en *dólares* y `AL30` abierto')
    expect(q(el, 'strong').map(n => n.textContent)).toEqual(['GGAL'])
    expect(q(el, 'em').map(n => n.textContent)).toEqual(['dólares'])
    expect(q(el, 'code').map(n => n.textContent)).toEqual(['AL30'])
    expect(el.textContent).toBe('Tenés GGAL en dólares y AL30 abierto')
  })

  it('renders # to ### headings as strong lines, never as h1-h6', () => {
    const el = render('# Uno\n## Dos\n### Tres\ntexto')
    expect(q(el, 'h1,h2,h3,h4,h5,h6')).toHaveLength(0)
    expect(q(el, 'p.font-semibold').map(n => n.textContent)).toEqual(['Uno', 'Dos', 'Tres'])
    expect(el.textContent).not.toContain('#')
  })

  it('renders bullet lists for -, * and •', () => {
    const el = render('- uno\n* dos\n• tres')
    expect(q(el, 'ul')).toHaveLength(1)
    expect(q(el, 'ul > li').map(n => n.textContent)).toEqual(['uno', 'dos', 'tres'])
  })

  it('renders numbered lists and keeps a bullet list after it separate', () => {
    const el = render('1. primero\n2. segundo\n3) tercero\n- viñeta')
    expect(q(el, 'ol > li').map(n => n.textContent)).toEqual(['primero', 'segundo', 'tercero'])
    expect(q(el, 'ul > li').map(n => n.textContent)).toEqual(['viñeta'])
  })

  it('does not mistake *italic* or **bold** at the start of a line for a bullet', () => {
    const el = render('**Total:** USD 100\n\n*nota* final')
    expect(q(el, 'ul,li')).toHaveLength(0)
    expect(q(el, 'strong')).toHaveLength(1)
    expect(q(el, 'em')).toHaveLength(1)
  })

  it('renders a GFM table with accessible markup, right-aligned numbers and a scrolling wrapper', () => {
    const el = render('| Ticker | Valor | Día |\n|---|---|---|\n| GGAL | 1.234,50 | +3,1 % |\n| AL30 | 980,00 | −0,4 % |')
    const table = el.querySelector('table')!
    expect(table.parentElement!.className).toContain('overflow-x-auto')
    expect(q(el, 'thead th').map(n => n.getAttribute('scope'))).toEqual(['col', 'col', 'col'])
    expect(q(el, 'thead th').map(n => n.textContent)).toEqual(['Ticker', 'Valor', 'Día'])
    expect(q(el, 'tbody tr')).toHaveLength(2)
    const heads = q(el, 'thead th')
    expect(heads[0].className).not.toContain('text-right')
    expect(heads[1].className).toContain('text-right')
    expect(heads[2].className).toContain('text-right')
    const first = q(el, 'tbody tr')[0]
    expect(first.children[0].textContent).toBe('GGAL')
    expect(first.children[0].className).not.toContain('text-right')
    expect(first.children[1].className).toContain('text-right')
    expect(first.children[2].className).toContain('text-right')
    expect(tones(el)).toEqual(['ok:+3,1 %', 'danger:−0,4 %'])
  })

  it('renders a table without outer pipes and pads short rows', () => {
    const el = render('a | b\n--- | ---\n1 | 2\n3 |')
    expect(q(el, 'tbody tr')[1].children).toHaveLength(2)
    expect(q(el, 'tbody tr')[0].textContent).toBe('12')
  })
})

describe('RichText signed amounts', () => {
  it.each([
    ['+3,1 %', 'ok'],
    ['−196,40', 'danger'],
    ['-0,4 %', 'danger'],
    ['+USD 74,80', 'ok'],
    ['−USD 38,20', 'danger'],
    ['-US$ 5,00', 'danger'],
  ])('colors %s as %s', (amount, tone) => {
    const el = render(`Resultado ${amount} hoy.`)
    expect(tones(el)).toEqual([`${tone}:${amount}`])
    expect(el.textContent).toBe(`Resultado ${amount} hoy.`)
  })

  it('colors an amount at the start of a line and inside bold/list items', () => {
    const el = render('+2,5 % arriba\n\n- **GGAL** −1,2 %')
    expect(tones(el)).toEqual(['ok:+2,5 %', 'danger:−1,2 %'])
  })

  it('leaves unsigned numbers, zero, dates and ranges neutral', () => {
    const el = render('Valor 1.234,50 USD, 3,1 %, fecha 2024-05-01, rango 10-20, ahora +0,0 %.')
    expect(tones(el)).toEqual([])
  })

  it('does not swallow the sentence punctuation after an amount', () => {
    const el = render('Subió +3,1%, bajó −2.')
    expect(tones(el)).toEqual(['ok:+3,1%', 'danger:−2'])
  })
})

describe('RichText safety', () => {
  it('renders links as their text only', () => {
    const el = render('Mirá [este informe](https://evil.example/x) ahora, [otro](javascript:alert(1)).')
    expect(q(el, 'a')).toHaveLength(0)
    expect(el.textContent).toBe('Mirá este informe ahora, otro.')
    expect(el.innerHTML).not.toContain('evil.example')
    expect(el.innerHTML).not.toContain('href')
  })

  it('leaves bare URLs as plain text, not anchors', () => {
    const el = render('Fuente: https://example.com/a?b=1 listo')
    expect(q(el, 'a')).toHaveLength(0)
    expect(el.textContent).toBe('Fuente: https://example.com/a?b=1 listo')
  })

  it('never creates an img from markdown image syntax', () => {
    const el = render('![logo](https://example.com/x.png)')
    expect(q(el, 'img')).toHaveLength(0)
    expect(el.innerHTML).not.toContain('example.com')
  })

  it('shows HTML as text and creates no element for it', () => {
    const payload = '<img src=x onerror=alert(1)> y <script>alert(2)</script> <b>negrita</b>'
    const el = render(payload)
    expect(q(el, 'img,script,b,[onerror]')).toHaveLength(0)
    expect(el.textContent).toBe(payload)
  })

  it('keeps HTML inert inside tables, lists, headings, bold and code', () => {
    const el = render('# <img src=x onerror=alert(1)>\n- <script>x</script>\n\n| <img src=x onerror=alert(3)> |\n|---|\n| **<script>y</script>** |\n\n`<img src=x onerror=alert(4)>`')
    expect(q(el, 'img,script,[onerror]')).toHaveLength(0)
    expect(el.textContent).toContain('<script>y</script>')
  })

  it('uses no inline styles or hard-coded colors', () => {
    const el = render('**a** +1,0 % −2,0 %\n\n| a | b |\n|---|---|\n| 1 | +2 |')
    expect(el.innerHTML).not.toMatch(/style=|#[0-9a-f]{3,6}\b|text-(red|green|emerald|rose)/i)
  })
})

describe('RichText streaming safety', () => {
  it.each([
    ['unclosed bold', 'Tenés **GGA'],
    ['unclosed italic', 'Tenés *GGA'],
    ['unclosed code', 'Tenés `GGA'],
    ['unclosed link', 'Mirá [texto](http://x'],
    ['bracket only', 'Mirá [texto'],
    ['lone bang', 'Hola !'],
    ['header-only table', '| Ticker | Valor |'],
    ['header + half separator', '| Ticker | Valor |\n|---|-'],
    ['header + full separator, no rows', '| Ticker | Valor |\n|---|---|'],
    ['lone pipe', '|'],
    ['empty', ''],
    ['lone markers', '** * ` # - 1.'],
    ['empty bold', '**** ** **'],
  ])('renders %s without throwing', (_n, text) => {
    expect(() => render(text)).not.toThrow()
  })

  it('shows unclosed markers as literal text', () => {
    expect(render('Tenés **GGA').textContent).toBe('Tenés **GGA')
  })

  it('renders every prefix of a full answer without throwing', () => {
    const full = '## Cartera\n\n**Total** +3,1 % y [link](http://x)\n\n- uno\n1. dos\n\n| A | B |\n|---|---|\n| x | −1,0 % |\n\n`code` *it*'
    for (let i = 0; i <= full.length; i++) expect(() => render(full.slice(0, i))).not.toThrow()
  })
})

describe('RichText performance', () => {
  it.each([
    ['plain line', 'a'.repeat(4000)],
    ['digits after a sign', '+' + '1'.repeat(4000)],
    ['separators', '+' + '1,'.repeat(2000)],
    ['unclosed bold markers', '**a '.repeat(1000)],
    ['unclosed italic markers', '*a '.repeat(1300)],
    ['unclosed links', '[a'.repeat(2000)],
    ['backticks', '`'.repeat(4000)],
    ['pipes', '|'.repeat(4000)],
    ['table separator', '|' + '---|'.repeat(800)],
    ['signs and spaces', '- '.repeat(2000)],
  ])('renders a 4,000-char %s quickly', (_n, text) => {
    const t0 = performance.now()
    render(text)
    expect(performance.now() - t0).toBeLessThan(1000)
  })
})
