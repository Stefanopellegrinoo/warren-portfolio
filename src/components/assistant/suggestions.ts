import { activeHref, NAV_ITEMS, PERSONAL_ITEMS } from '@/components/shell/nav'

// What the panel offers per page (odd/tasks/ai-experience.md T2c, board C): the ticker of the asset page and of the chart
// are named in the text, so a click sends a complete question.

const short = (ticker: string) => ticker.slice(ticker.lastIndexOf(':') + 1)

/** The ticker of an asset page (`/activo/BCBA%3AGGAL` is `BCBA:GGAL`), undefined elsewhere. */
export function assetTicker(pathname: string): string | undefined {
  const asset = pathname.match(/^\/activo\/([^/?#]+)/)
  if (!asset) return undefined
  try { return decodeURIComponent(asset[1]) } catch { return asset[1] }
}

/** The ISIN of an ON page (`/ons/ARYPF0000012`), undefined elsewhere: `/ons/mi-cartera` and `/ons/carteras` are not ONs. */
export function onIsin(pathname: string): string | undefined {
  return pathname.match(/^\/ons\/([A-Za-z]{2}[A-Za-z0-9]{9}\d)(?:[/?#]|$)/)?.[1].toUpperCase()
}

/** The page as the context line names it: the asset's ticker, the menu entry, or "esta página". */
export function pageLabel(pathname: string): { text: string; known: boolean } {
  const ticker = assetTicker(pathname)
  if (ticker) return { text: short(ticker), known: true }
  const href = activeHref(pathname)
  const item = [...NAV_ITEMS, ...PERSONAL_ITEMS].find(i => i.href === href)
  return item ? { text: item.label, known: true } : { text: 'esta página', known: false }
}

/** The question an asset's "Preguntar a Warren" asks, and the first suggestion on its page. */
export const howIsTicker = (ticker: string) => `¿Cómo viene ${short(ticker)} en mi cartera?`

const DEFAULT = ['¿Cómo viene mi cartera hoy?', '¿Qué posición pesa más?', 'Avisame si GGAL cae 5%']

export function suggestionsFor(pathname: string, chartSymbol: string): string[] {
  const ticker = assetTicker(pathname)
  if (ticker) {
    const t = short(ticker)
    return [howIsTicker(ticker), `¿Qué alertas tengo para ${t}?`, `Avisame si ${t} cae 5%`]
  }
  if (onIsin(pathname)) return ['¿Cómo viene esta ON?', '¿Qué riesgo tiene esta ON?', '¿Qué TIR tiene esta ON?']
  if (pathname.startsWith('/trading')) {
    const t = chartSymbol ? short(chartSymbol) : ''
    return ['¿Qué alertas tengo cerca de este precio?', ...(t ? [howIsTicker(chartSymbol), `Avisame si ${t} cae 5%`] : [])]
  }
  if (pathname.startsWith('/history')) return ['¿Cuánto compré este mes?', '¿Cuál fue mi mejor operación cerrada?', '¿Cómo viene mi cartera hoy?']
  return DEFAULT
}
