'use client'

import { AnalysisCard } from '@/components/asset/resumen/AnalysisCard'

// odd/tasks/ai-experience.md S13, T9d: "Analizar con IA" on the ON page is the asset page's card (T9b), with the ISIN as the
// ticker and the ON's own words: its analysis is based on the data's date, not on a balance.
export default function OnAnalysisCard({ isin, ticker, className }: { isin: string; ticker: string; className?: string }) {
  return (
    <AnalysisCard
      ticker={isin}
      className={className}
      copy={{
        basedOn: 'Basado en los datos al',
        analyzing: 'Analizando la ON…',
        newData: 'Hay datos nuevos',
        notSetUp: 'Configurá el asistente para analizar esta ON con IA.',
        question: `Contame más del análisis de la ON ${ticker}.`,
      }}
    />
  )
}
