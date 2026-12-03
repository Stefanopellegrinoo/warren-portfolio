// An in-memory supabase-js stand-in for the chats routes' tests: select / update / delete with eq filters
// (including PostgREST json paths like `content->>toolCallId`), order, limit, and a record of every operation.
export type Row = Record<string, unknown>
export interface Op {
  table: string
  op: 'select' | 'update' | 'delete'
  payload?: unknown
  filters: [string, unknown][]
  cols?: string
}

const at = (row: Row, col: string): unknown => {
  const [head, ...path] = col.split(/->>|->/)
  let v: unknown = row[head]
  for (const k of path) v = v && typeof v === 'object' ? (v as Row)[k] : undefined
  return v === undefined || v === null ? v : typeof v === 'object' ? JSON.stringify(v) : String(v)
}

export function makeDb(tables: Record<string, Row[]>, ops: Op[], opts: { error?: () => unknown } = {}) {
  return {
    from(table: string) {
      let op: Op['op'] = 'select', payload: unknown, cols: string | undefined, sort: [string, boolean] | null = null, max = Infinity, returning = false
      const filters: [string, unknown][] = []
      const chain = {
        select: (c?: string) => { if (op === 'select') cols = c; else returning = true; return chain },
        update: (p: unknown) => { op = 'update'; payload = p; return chain },
        delete: () => { op = 'delete'; return chain },
        eq: (c: string, v: unknown) => { filters.push([c, v]); return chain },
        order: (c: string, o?: { ascending?: boolean }) => { sort = [c, o?.ascending ?? true]; return chain },
        limit: (n: number) => { max = n; return chain },
        maybeSingle: async () => {
          const r = await run()
          // PostgREST answers an error (PGRST116) when a single-row read matches several rows.
          if (!r.error && (r.data?.length ?? 0) > 1) return { data: null, error: { code: 'PGRST116', message: 'JSON object requested, multiple (or no) rows returned' } }
          return { data: (r.data as Row[] | null)?.[0] ?? null, error: r.error }
        },
        then: (res: (v: unknown) => unknown, rej?: (e: unknown) => unknown) => run().then(res, rej),
      }
      async function run(): Promise<{ data: Row[] | null; error: unknown }> {
        ops.push({ table, op, payload, filters: [...filters], cols })
        const error = opts.error?.()
        if (error) return { data: null, error }
        const rows = (tables[table] ??= [])
        const mine = rows.filter(r => filters.every(([c, v]) => at(r, c) === (v === null ? null : String(v))))
        if (op === 'delete') {
          tables[table] = rows.filter(r => !mine.includes(r))
          return { data: returning ? mine.map(r => ({ id: r.id })) : null, error: null }
        }
        if (op === 'update') {
          for (const r of mine) Object.assign(r, payload)
          return { data: returning ? mine.map(r => ({ id: r.id })) : null, error: null }
        }
        let out = mine
        if (sort) {
          const [c, asc] = sort
          out = [...out].sort((a, b) => (String(a[c]) < String(b[c]) ? -1 : String(a[c]) > String(b[c]) ? 1 : 0) * (asc ? 1 : -1))
        }
        return { data: out.slice(0, max), error: null }
      }
      return chain
    },
  }
}
