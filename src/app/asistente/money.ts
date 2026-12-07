import { formatNumber } from '@/lib/utils'

/** Dollar amount of Estadísticas: "USD 12,35"; under a cent "< USD 0,01"; zero "USD 0,00". */
export function usd(v: number): string {
  if (v > 0 && v < 0.01) return '< USD 0,01'
  return `USD ${formatNumber(v)}`
}
