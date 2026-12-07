// odd/tasks/ai-experience.md T2b (S2): renders assistant answers.
// A tiny block parser + inline scanner. Everything ends up as React text nodes (escaped);
// links and images only keep their text, nothing here can create an <a>, <img> or raw HTML.
// No nested quantifiers: block parsing splits strings, inline scanning uses indexOf.
import type { ReactNode } from 'react'

type Block =
  | { k: 'p'; lines: string[] }
  | { k: 'h'; text: string }
  | { k: 'list'; ordered: boolean; items: string[] }
  | { k: 'table'; head: string[]; rows: string[][] }

const HEADING = /^#{1,3}\s+(.*)$/
const BULLET = /^[-*•]\s+(.*)$/
const NUMBERED = /^\d{1,3}[.)]\s+(.*)$/
const SEP_CELL = /^:?-+:?$/
const NUMERIC = /^[+−-]?(?:(?:USD|US\$|\$|ARS)\s?)?\d+(?:[.,]\d+)*(?:\s?%)?$/
// A sign must start a word, so dates (2024-05-01) and ranges (10-20) stay neutral.
const SIGNED = /(^|[\s(])([+−-])(?:(?:USD|US\$|\$|ARS)\s?)?\d+(?:[.,]\d+)*(?:\s?%)?/g

const splitRow = (line: string) => line.trim().replace(/^\|/, '').replace(/\|$/, '').split('|').map(c => c.trim())
const isSeparator = (line: string, cols: number) => {
  const cells = splitRow(line)
  return cells.length === cols && cells.every(c => SEP_CELL.test(c))
}

function parseBlocks(text: string): Block[] {
  const lines = text.split('\n').map(l => l.replace(/\r$/, ''))
  const blocks: Block[] = []
  let para: string[] = []
  const flush = () => { if (para.length) blocks.push({ k: 'p', lines: para }); para = [] }
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i].trim()
    if (!line) { flush(); continue }
    const head = HEADING.exec(line)
    const item = BULLET.exec(line) ?? NUMBERED.exec(line)
    if (head) { flush(); blocks.push({ k: 'h', text: head[1] }) }
    else if (item) {
      flush()
      const ordered = !BULLET.test(line)
      const last = blocks[blocks.length - 1]
      if (last?.k === 'list' && last.ordered === ordered) last.items.push(item[1])
      else blocks.push({ k: 'list', ordered, items: [item[1]] })
    } else if (line.includes('|') && i + 1 < lines.length && isSeparator(lines[i + 1], splitRow(line).length)) {
      flush()
      const head = splitRow(line)
      const rows: string[][] = []
      for (i += 2; i < lines.length && lines[i].includes('|'); i++) rows.push(splitRow(lines[i]))
      i--
      blocks.push({ k: 'table', head, rows })
    } else para.push(line)
  }
  flush()
  return blocks
}

function signed(text: string, key: string): ReactNode[] {
  const out: ReactNode[] = []
  let at = 0
  for (const m of text.matchAll(SIGNED)) {
    const start = m.index + m[1].length
    const amount = m[0].slice(m[1].length)
    if (start > at) out.push(text.slice(at, start))
    const zero = !/[1-9]/.test(amount)
    out.push(<span key={`${key}-${start}`} className={zero ? undefined : m[2] === '+' ? 'text-ok' : 'text-danger'}>{amount}</span>)
    at = start + amount.length
  }
  if (at < text.length) out.push(text.slice(at))
  return out
}

// index of the `)` closing a link target that starts at `from`, allowing balanced inner parens; -1 if unclosed
function closeParen(s: string, from: number): number {
  for (let depth = 0, j = from; j < s.length; j++) {
    if (s[j] === '(') depth++
    else if (s[j] === ')' && depth-- === 0) return j
  }
  return -1
}

// `*` italic: opener not followed by a space, closer not preceded by one.
function inline(s: string, key = 'i', allowEmphasis = true): ReactNode[] {
  const out: ReactNode[] = []
  let text = ''
  const flush = () => { if (text) out.push(...signed(text, `${key}-t${out.length}`)); text = '' }
  for (let i = 0; i < s.length;) {
    const rest = s.slice(i, i + 2)
    let close = -1
    if (s[i] === '`' && (close = s.indexOf('`', i + 1)) > i + 1) {
      flush()
      out.push(<code key={`${key}-${i}`} className="rounded bg-surface-2 px-1 font-mono text-[0.9em]">{s.slice(i + 1, close)}</code>)
      i = close + 1
    } else if (allowEmphasis && rest === '**' && (close = s.indexOf('**', i + 2)) > i + 2) {
      flush()
      out.push(<strong key={`${key}-${i}`} className="font-semibold">{inline(s.slice(i + 2, close), `${key}-${i}`, false)}</strong>)
      i = close + 2
    } else if (allowEmphasis && s[i] === '*' && rest !== '**' && s[i + 1] !== ' ' && (close = s.indexOf('*', i + 1)) > i + 1 && s[close - 1] !== ' ') {
      flush()
      out.push(<em key={`${key}-${i}`}>{s.slice(i + 1, close)}</em>)
      i = close + 1
    } else if (s[i] === '[' && (close = s.indexOf(']', i + 1)) > 0 && s[close + 1] === '(' && closeParen(s, close + 2) > 0) {
      text += s.slice(i + 1, close) // link: keep the text, drop the target
      i = closeParen(s, close + 2) + 1
    } else {
      // an unclosed marker stays literal; `**` is consumed whole so it is not retried as `*`
      const len = rest === '**' ? 2 : 1
      text += s.slice(i, i + len)
      i += len
    }
  }
  flush()
  return out
}

function Table({ head, rows }: { head: string[]; rows: string[][] }) {
  const cols = head.length
  const cell = (r: string[], c: number) => r[c] ?? ''
  const numeric = head.map((_, c) => {
    const vals = rows.map(r => cell(r, c)).filter(Boolean)
    return vals.length > 0 && vals.every(v => NUMERIC.test(v))
  })
  const align = (c: number) => (numeric[c] ? 'text-right' : 'text-left')
  return (
    <div className="overflow-x-auto rounded-md border border-line bg-surface px-3 py-0.5" role="region" aria-label="Tabla" tabIndex={0}>
      <table className="w-full border-collapse text-sm tabular-nums">
        <thead>
          <tr>
            {head.map((h, c) => (
              <th key={c} scope="col" className={`whitespace-nowrap border-b border-line-strong py-1.5 pr-3 text-[13px] font-normal text-ink-3 last:pr-0 ${align(c)}`}>{inline(h, `h${c}`, false)}</th>
            ))}
          </tr>
        </thead>
        <tbody>
          {rows.map((r, ri) => (
            <tr key={ri} className="border-b border-line last:border-b-0">
              {Array.from({ length: cols }, (_, c) => {
                const className = `whitespace-nowrap py-2 pr-3 last:pr-0 ${align(c)}`
                const content = inline(cell(r, c), `r${ri}c${c}`)
                return c === 0 && !numeric[0] ? <th key={c} scope="row" className={`${className} font-normal`}>{content}</th> : <td key={c} className={className}>{content}</td>
              })}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  )
}

export default function RichText({ text }: { text: string }) {
  return (
    <div className="space-y-2 break-words text-ink">
      {parseBlocks(text).map((b, i) => {
        const key = `b${i}`
        if (b.k === 'h') return <p key={key} className="font-semibold">{inline(b.text, key)}</p>
        if (b.k === 'table') return <Table key={key} head={b.head} rows={b.rows} />
        if (b.k === 'list') {
          const Tag = b.ordered ? 'ol' : 'ul'
          return (
            <Tag key={key} className={`${b.ordered ? 'list-decimal' : 'list-disc'} space-y-0.5 pl-5 marker:text-ink-3`}>
              {b.items.map((it, j) => <li key={j}>{inline(it, `${key}-${j}`)}</li>)}
            </Tag>
          )
        }
        return (
          <p key={key}>
            {b.lines.map((l, j) => (j ? [<br key={`br${j}`} />, ...inline(l, `${key}-${j}`)] : inline(l, `${key}-${j}`)))}
          </p>
        )
      })}
    </div>
  )
}
