'use client'

import { Sparkles } from 'lucide-react'
import { askAssistant } from './open-state'

// odd/tasks/ai-experience.md T6 (S5): a small button beside a figure that asks the assistant where it comes from.
// `question` is built by `explainQuestion` (src/lib/ai/explain.ts). 24 px on desktop; 44 px on phones, with negative
// margins so the taller target does not push its row apart or sit far from its figure. Inline, so a figure that wraps keeps it
// after its last word.
export default function ExplainButton({ label, question }: { label: string; question: string }) {
  return (
    <button
      type="button"
      aria-label={`Explicar ${label}`}
      title={`Explicar ${label}`}
      onClick={e => askAssistant(question, e.currentTarget)}
      className="inline-grid h-6 w-6 flex-none place-items-center align-middle rounded-md text-ink-3 hover:bg-hover hover:text-ink focus-visible:outline focus-visible:outline-2 focus-visible:outline-ring max-[819px]:-my-2.5 max-[819px]:-ml-2 max-[819px]:h-11 max-[819px]:w-11"
    >
      <Sparkles className="h-3.5 w-3.5" strokeWidth={1.5} aria-hidden="true" />
    </button>
  )
}
