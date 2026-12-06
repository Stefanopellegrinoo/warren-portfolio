'use client'

import { BarChart, Bar, XAxis, YAxis, CartesianGrid, Tooltip, ResponsiveContainer } from 'recharts'
import { AXIS, GRID, TOOLTIP } from '@/components/charts/tokens'
import { formatNumber } from '@/lib/utils'
import { usd } from './money'

export interface UsageDay { date: string; label: string; inputTokens: number; outputTokens: number; listCostUsd: number }

const tokens = (v: number) => formatNumber(v, { decimals: 0 })
const axisTokens = (v: number) => (v >= 1000 ? `${formatNumber(v / 1000, { decimals: 0 })}k` : tokens(v))
const axisUsd = (v: number) => formatNumber(v, { decimals: v >= 10 ? 0 : 2 })

/** The recharts bars of Estadísticas, loaded with the tab (odd/tasks/rendimiento.md S9). Tokens stack input and output; cost is one series. */
export default function UsageBars({ data, metric = 'tokens' }: { data: UsageDay[]; metric?: 'tokens' | 'cost' }) {
  const cost = metric === 'cost'
  return (
    <ResponsiveContainer width="100%" height="100%">
      <BarChart data={data} margin={{ top: 4, right: 0, bottom: 0, left: 0 }}>
        <CartesianGrid {...GRID} />
        <XAxis dataKey="label" {...AXIS} interval="preserveStartEnd" minTickGap={16} />
        <YAxis {...AXIS} width={44} tickFormatter={cost ? axisUsd : axisTokens} />
        <Tooltip {...TOOLTIP} formatter={(value: number, name: string) => [cost ? usd(value) : tokens(value), name]} />
        {cost ? (
          <Bar dataKey="listCostUsd" name="Gasto" fill="var(--series-3)" radius={[2, 2, 0, 0]} maxBarSize={20} />
        ) : (
          <>
            <Bar dataKey="inputTokens" name="Entrada" stackId="t" fill="var(--series-1)" maxBarSize={20} />
            <Bar dataKey="outputTokens" name="Salida" stackId="t" fill="var(--series-2)" radius={[2, 2, 0, 0]} maxBarSize={20} />
          </>
        )}
      </BarChart>
    </ResponsiveContainer>
  )
}
