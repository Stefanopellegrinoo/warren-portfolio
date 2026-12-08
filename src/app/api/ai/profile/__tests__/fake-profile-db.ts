// An in-memory ai_investor_profile behind the supabase-js calls the profile routes make (session client, RLS), recording each one.
export type ProfileRow = Record<string, unknown> & { user_id: string }

export function makeProfileDb(state: { rows: ProfileRow[]; error: unknown; calls: unknown[][] }) {
  const pick = (r: ProfileRow, cols: string) => Object.fromEntries(cols.split(',').map(c => c.trim()).map(c => [c, r[c]]))
  return {
    from(table: string) {
      state.calls.push(['from', table])
      let op = 'select', cols = '*', payload: ProfileRow = { user_id: '' }, userId: unknown
      const chain = {
        select: (c: string) => { cols = c; state.calls.push([op, 'select', c]); return chain },
        upsert: (p: ProfileRow, opts: unknown) => { op = 'upsert'; payload = p; state.calls.push(['upsert', p, opts]); return chain },
        delete: () => { op = 'delete'; return chain },
        eq: (col: string, v: unknown) => { state.calls.push([op, 'eq', col, v]); if (col === 'user_id') userId = v; return chain },
        maybeSingle: () => run(),
        single: () => run(),
        then: (res: (v: unknown) => unknown, rej?: (e: unknown) => unknown) => run().then(res, rej),
      }
      async function run() {
        if (state.error) return { data: null, error: state.error }
        const mine = state.rows.find(r => r.user_id === (userId ?? payload.user_id))
        if (op === 'select') return { data: mine ? pick(mine, cols) : null, error: null }
        if (op === 'delete') { state.rows = state.rows.filter(r => r !== mine); return { data: null, error: null } }
        // upsert: only the columns sent are written; the others keep their value or their default
        if (mine) Object.assign(mine, payload)
        else state.rows.push({ free_text: '', recommendation_level: 'opinion', notes: [], objective: null, horizon: null, risk: null, experience: null, currency: null, ...payload })
        const row = state.rows.find(r => r.user_id === payload.user_id)!
        return { data: pick(row, cols), error: null }
      }
      return chain
    },
  }
}
