import type { SupabaseClient } from '@supabase/supabase-js'

// Contract shared by the provider adapters (providers.ts), the read tools (tools.ts) and the chat
// route (odd/tasks/ai-assistant.md, S2–S5). Provider-neutral: each adapter converts to its API.

/** A tool the model may call. */
export interface ToolDef {
  name: string
  description: string
  /** JSON Schema of the tool input, `{ type: 'object', properties, required }`. */
  inputSchema: Record<string, unknown>
}

export interface ToolCall {
  id: string
  name: string
  input: unknown
}

export type ChatMessage =
  | { role: 'user'; content: string }
  | { role: 'assistant'; content: string; toolCalls?: ToolCall[] }
  | { role: 'tool'; toolCallId: string; name: string; content: string }

export type StopReason = 'end' | 'tool_use' | 'max_tokens' | 'other'

/** The tokens the provider reported for one call (odd/tasks/ai-experience.md S8). */
export interface TokenUsage {
  inputTokens: number
  outputTokens: number
  /** Dollars charged for the call, as the provider reported it (OpenCode Go: 0 inside the plan). Omitted when not reported (S9). */
  costUsd?: number
  /** Dollars at the model's list price, as the provider reported it. Omitted when not reported (S9). */
  listCostUsd?: number
}

/** What a provider stream yields, in order: text and tool calls, then exactly one done or error. */
export type StreamEvent =
  | { type: 'text'; text: string }
  | { type: 'tool_call'; call: ToolCall }
  /** `usage` is omitted when the provider sent none. */
  | { type: 'done'; stopReason: StopReason; usage?: TokenUsage }
  | { type: 'error'; status?: number; message: string }

/** What a server-side tool runs with: the signed-in user's own session client, under RLS. */
export interface ToolContext {
  supabase: SupabaseClient
  userId: string
}
