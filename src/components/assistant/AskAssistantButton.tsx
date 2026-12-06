'use client'

import { Sparkles } from 'lucide-react'
import { askAssistant } from './open-state'

// odd/tasks/ai-experience.md T6 (S3): opens the assistant with the question ready, as the Copilot of TradingView does.
export default function AskAssistantButton({ question, className = '' }: { question: string; className?: string }) {
  return (
    <button
      type="button"
      onClick={e => askAssistant(question, e.currentTarget)}
      className={`inline-flex min-h-8 flex-none items-center gap-1.5 rounded-md border border-line-strong bg-surface px-3 text-[13px] font-medium text-ink hover:bg-hover focus-visible:outline focus-visible:outline-2 focus-visible:outline-ring max-[819px]:min-h-11 ${className}`.trim()}
    >
      <Sparkles className="h-3.5 w-3.5 text-accent-ink" strokeWidth={1.5} aria-hidden="true" />
      Preguntar a Warren
    </button>
  )
}
