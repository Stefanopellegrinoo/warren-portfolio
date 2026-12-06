import type { Currency } from '@/lib/multicurrency'

// odd/tasks/ai-experience.md T6 (S5): what each figure Warren shows means, in one place. Each text is written from the code
// that computes the figure (named per entry); `__tests__/explain.test.ts` pins them to that code's behavior. When a formula
// changes, change its text here: the assistant repeats it to the user.

/** Longest message the assistant's box takes (AssistantPanel MAX_CHARS). */
const MAX_QUESTION = 4000

/**
 * The question a figure's "Explicar" button sends. `shown` is the figure as the screen shows it, with its currency.
 * A definition that would pass the limit is cut, never the question around it.
 */
export function explainQuestion(label: string, shown: string, definition: string): string {
  const head = `Explicame ${label}: ${shown}. En Warren se calcula así: `
  const tail = '. ¿De dónde sale en mi cartera?'
  const room = MAX_QUESTION - head.length - tail.length
  const text = definition.trim().replace(/\.$/, '')
  return `${head}${text.length > room ? `${text.slice(0, Math.max(0, room - 1))}…` : text}${tail}`
}

// ── Resumen (ValueSection) ──────────────────────────────────────────────────────────────────────────────────────────
// The figures are `headline()` (src/lib/resumen/currency.ts). It has two branches: with the currency views (the summary
// carries `currencies`: pesos, dólar MEP or dólar cable, from `buildCurrencyViews` in src/lib/multicurrency.ts) and without
// them (the engine's dollar summary, `calculatePortfolioSummary` in src/lib/portfolio-engine.ts).

export type HeadlineFigure = 'total' | 'day' | 'open' | 'realized' | 'capital'

/** How the selected currency reads in a definition. */
const CURRENCY_NAME: Record<Currency, string> = { ARS: 'pesos', MEP: 'dólares MEP', CCL: 'dólares cable (CCL)' }
// multicurrency.ts: "MEP and cable are that ÷ today's rate" (the value is first worked out in pesos).
const FROM_PESOS: Record<Currency, string> = {
  ARS: '',
  MEP: ' Ese importe en pesos se divide por el dólar MEP de hoy.',
  CCL: ' Ese importe en pesos se divide por el dólar cable de hoy.',
}

/** `hasViews`: the summary carries the currency views, so the figures are in `currency`; otherwise they are in dollars. */
export function headlineDefinition(figure: HeadlineFigure, hasViews: boolean, currency: Currency): string {
  const name = CURRENCY_NAME[currency]
  if (!hasViews) {
    switch (figure) {
      // portfolio-engine.ts: total_market_value = stock market value + ON market value + cashBalance. A position with no quote is
      // valued by portfolio-valuation.ts: last close (ONs only), else its cost.
      case 'total': return 'Lo que valen hoy tus posiciones con su última cotización, más la caja, en dólares. Una posición sin cotización se toma a su costo (las ONs, primero a su último cierre).'
      // portfolio-engine.ts: day_pnl = Σ quote.change × quantity; day_pnl_pct = day / (value − day) over positions, cash left out.
      case 'day': return 'Cuánto se movió hoy lo que tenés, en dólares: la variación del día de cada cotización por la cantidad que tenés, sumada. El porcentaje es ese movimiento sobre lo que valían ayer esas posiciones, sin la caja.'
      // portfolio-engine.ts: open_pnl = market value − total_invested; open_pnl_pct = open_pnl / total_invested.
      case 'open': return 'Lo que valen hoy tus posiciones abiertas menos lo que costaron (costo promedio por la cantidad), en dólares. Todavía no vendiste, así que no está realizado. El porcentaje es ese resultado sobre el costo.'
      // positions-payload.ts: realized = Σ pnl of the sales (closed trades); dividends and coupons are not in it here.
      case 'realized': return 'Lo que ganaste o perdiste en las ventas que ya hiciste (precio de venta menos costo promedio), en dólares. No incluye dividendos ni cupones.'
      // currency.ts headline(): capital = summary.total_invested + summary.cash.balance.
      case 'capital': return 'Lo que costaron las posiciones abiertas más el saldo de la caja, en dólares. No es la plata que pusiste: no cuenta lo ya vendido ni lo que se ganó o perdió.'
    }
  }
  switch (figure) {
    // multicurrency.ts header and buildCurrencyViews: totals.value = stocks + ons + cash; an unpriced position is out of the totals.
    case 'total': return `Lo que valen hoy tus posiciones más la caja, en ${name}. Las acciones y los CEDEARs locales se valúan con su precio en pesos, las ONs con su valor en dólar MEP y el resto con su valor en dólar cable (estimado).${FROM_PESOS[currency]} La caja es tu saldo en dólares del broker, que se toma como dólar MEP. Una posición sin precio queda fuera del total.`
    // multicurrency.ts: dayChange = each price's move at today's dollar (the dollar's own move is not in it); dayChangePct over what those positions were worth yesterday.
    case 'day': return `Cuánto se movió hoy lo que tenés, en ${name}: la variación del día de cada precio${currency === 'ARS' ? '' : ', al dólar de hoy'}, sumada. El movimiento del propio dólar no está incluido. El porcentaje es ese movimiento sobre lo que valían ayer esas mismas posiciones, sin la caja.`
    // multicurrency.ts: openPnl = (stocks + ons) − invested; each purchase's cost uses the dollar of its trade date, the value today's.
    case 'open': return `Lo que valen hoy tus posiciones abiertas menos lo que costaron, en ${name}. El valor es el de hoy; el costo de cada compra se convierte con el dólar de la fecha en que la hiciste. Todavía no vendiste, así que no está realizado. El porcentaje es ese resultado sobre el costo.`
    // multicurrency.ts: realized = Σ (sale results + dividends + coupons) per ticker, each with the dollar of its date; an ON amortization is capital returned, not income.
    case 'realized': return `Lo que ganaste o perdiste en las ventas que ya hiciste, más los dividendos y cupones cobrados, en ${name}. Cada importe se convierte con el dólar de su fecha. Las amortizaciones de ONs son capital devuelto: no cuentan como ganancia.`
    // currency.ts headline(): capital = totals.invested[currency] + totals.cash[currency].
    case 'capital': return `Lo que costaron las posiciones abiertas más el saldo de la caja, en ${name}. No es la plata que pusiste: no cuenta lo ya vendido ni lo que se ganó o perdió.`
  }
}

// ── Rendimiento (/statistics) ───────────────────────────────────────────────────────────────────────────────────────

/** The scope of DetailedStats: the stocks tab (acciones and CEDEARs) or the ONs tab. */
export type StatsScope = 'stocks' | 'ons'
export type StatsKpi = 'totalResult' | 'winRate' | 'bestOperation' | 'worstOperation' | 'income' | 'salesCount' | 'avgWin' | 'avgLoss' | 'profitFactor' | 'holding'

/** "Resultado de acciones" and "Resultado de ONs" on the whole-portfolio tab: `valueOf` in src/app/statistics/page.tsx. */
export function classResultDefinition(cls: StatsScope, currency: Currency): string {
  const name = CURRENCY_NAME[currency]
  // page.tsx valueOf: byClass[c].openPnl[currency] + byClass[c].realized[currency] (multicurrency.ts byClass).
  return cls === 'stocks'
    ? `Lo que ganaste o perdiste con tus acciones y CEDEARs, en ${name} (la moneda que elegiste en Resumen): el resultado abierto (lo que valen hoy menos lo que costaron las que todavía tenés) más el realizado (ventas y dividendos cobrados). Con un resumen guardado antes de que existiera este dato no se calcula y muestra un guion.`
    : `Lo que ganaste o perdiste con tus ONs, en ${name} (la moneda que elegiste en Resumen): el resultado abierto (lo que valen hoy menos lo que costaron las que todavía tenés) más el realizado (ventas y cupones cobrados; las amortizaciones son capital devuelto). Con un resumen guardado antes de que existiera este dato no se calcula y muestra un guion.`
}

// What an unpriced position is worth: position-stats.ts enrichPositionsForStats / portfolio-valuation.ts applyValuationRule.
const BASIS: Record<StatsScope, string> = {
  stocks: 'Una posición sin cotización se valúa a su costo, sin resultado abierto.',
  ons: 'Una posición sin cotización se valúa a su último cierre o, si no lo hay, a su costo.',
}

/** The tabs of acciones and ONs: `GET /api/statistics?universe=stocks` and `/api/statistics/ons`, shown by DetailedStats. All in dollars. */
export function statsDefinition(kpi: StatsKpi, scope: StatsScope): string {
  const stocks = scope === 'stocks'
  const income = stocks ? 'dividendos' : 'cupones'
  switch (kpi) {
    // route.ts: totalPnl = realizedPnl + openPnl; realizedPnl = Σ pnl of the sales + incomeReceived; openPnl = Σ (market value − total_invested).
    case 'totalResult': return `El resultado abierto más el realizado, en dólares. El abierto es lo que valen hoy tus posiciones menos lo que costaron. El realizado son los resultados de tus ventas más los ${income} cobrados. ${BASIS[scope]}`
    // trade-stats.ts: winRate = winners / closed trades (a winner is a sale with a positive result); null without sales.
    case 'winRate': return 'Qué parte de tus ventas dieron ganancia: ventas con resultado positivo sobre el total de ventas. Cuenta las ventas, no las posiciones abiertas. Sin ventas no hay tasa y muestra un guion.'
    // route.ts: `operations` = every open position (its open result) plus every sale (its result), sorted by result; biggestWinner is the first.
    case 'bestOperation': return 'La de mayor resultado entre tus posiciones abiertas (cada una con su resultado abierto, sin vender) y tus ventas (cada una con su resultado), en dólares. El porcentaje es sobre el costo.'
    // route.ts: biggestLoser = the last of those, only when its result is negative.
    case 'worstOperation': return 'La de menor resultado entre tus posiciones abiertas (cada una con su resultado abierto, sin vender) y tus ventas (cada una con su resultado), en dólares, solo si perdió. Si ninguna perdió, no hay peor operación.'
    // position-stats.ts classIncome: |quantity| × price of the DIVIDENDO and CUPON rows (plus the ONs' automatic coupons); route.ts incomeReceived = their sum.
    case 'income': return `La suma de los ${income} que cobraste en total, en dólares: cantidad por precio de cada cobro registrado${stocks ? '' : ', más los cupones automáticos del cronograma de la ON'}. Ya está incluida en el resultado realizado.`
    // trade-stats.ts: totalTrades = trades.length, one per sale (not per round trip).
    case 'salesCount': return 'Cuántas ventas hiciste: cada venta cuenta una vez, aunque sea parcial. No es un ciclo completo de compra y venta.'
    // trade-stats.ts: avgWin = gross profit / winners; null without a winning sale.
    case 'avgWin': return 'El resultado promedio de las ventas que dieron ganancia: la suma de esas ganancias dividida por su cantidad, en dólares. Sin ventas ganadoras muestra un guion.'
    // trade-stats.ts: avgLoss = gross loss / losers (negative); null without a losing sale.
    case 'avgLoss': return 'El resultado promedio de las ventas que dieron pérdida: la suma de esas pérdidas dividida por su cantidad, en dólares. Sin ventas perdedoras muestra un guion.'
    // trade-stats.ts: profitFactor = gross profit / |gross loss|; null with no losses (shown as ∞ if there are winners) or no sales (a dash).
    case 'profitFactor': return 'Las ganancias brutas de tus ventas sobre sus pérdidas brutas: 2x es que ganaste el doble de lo que perdiste, y menos de 1x es que perdiste más de lo que ganaste. Sin ventas perdedoras no se puede dividir y se muestra ∞ si hubo ganadoras; sin ventas, un guion.'
    // trade-stats.ts: avgHoldingDays = round(mean(days_held)); each sale's days run from the position's first purchase (average cost, no lots).
    case 'holding': return 'Los días promedio entre la primera compra de la posición y cada venta, redondeado. No sigue lotes: usa el costo promedio, así que una venta parcial cuenta desde la primera compra. Muestra también la tenencia mínima y la máxima.'
  }
}
