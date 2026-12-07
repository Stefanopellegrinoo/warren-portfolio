'use client'

import { useEffect, useState } from 'react'
import { load } from '@/lib/client-cache'
import type { PositionInsight } from '@/lib/portfolio-insights'

// odd/tasks/ai-experience.md S14, T10a: the 1 week, 1 month and year-to-date changes, read once and only when `wanted`
// (the user picked a period but today). A failure keeps what was there and can be asked again.

async function fetchInsights(): Promise<PositionInsight[]> {
  const res = await fetch('/api/portfolio/insights')
  if (!res.ok) throw new Error(String(res.status))
  const body: unknown = await res.json()
  const list = (body as { insights?: unknown } | null)?.insights
  if (!Array.isArray(list)) throw new Error('no insights')
  return list as PositionInsight[]
}

export function usePeriodInsights(wanted: boolean) {
  const [answer, setAnswer] = useState<{ insights: PositionInsight[] | null; error: boolean }>({ insights: null, error: false })
  const [attempt, setAttempt] = useState(0)

  useEffect(() => {
    if (!wanted) return
    let live = true
    load('resumen:insights', fetchInsights).then(
      insights => { if (live) setAnswer({ insights, error: false }) },
      () => { if (live) setAnswer({ insights: null, error: true }) },
    )
    return () => { live = false }
  }, [wanted, attempt])

  return {
    insights: answer.insights,
    error: answer.error,
    loading: wanted && !answer.error && !answer.insights,
    retry: () => { setAnswer({ insights: null, error: false }); setAttempt(n => n + 1) },
  }
}
