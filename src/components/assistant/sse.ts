// Parser for the assistant's `text/event-stream` (odd/tasks/ai-assistant.md, T3/T4 contract): one `data: <json>`
// event per blank-line-terminated block. EventSource cannot POST, so the panel reads the fetch body and feeds
// every chunk here; an event split across chunks (even inside a multibyte character) is joined before parsing.
export function createSseParser() {
  const decoder = new TextDecoder()
  let buffer = ''
  return {
    push(chunk: string | Uint8Array): unknown[] {
      buffer += typeof chunk === 'string' ? chunk : decoder.decode(chunk, { stream: true })
      const blocks = buffer.replace(/\r\n/g, '\n').split('\n\n')
      buffer = blocks.pop() ?? ''
      const events: unknown[] = []
      for (const block of blocks) {
        const data = block.split('\n').filter(l => l.startsWith('data:')).map(l => l.slice(5).replace(/^ /, '')).join('\n')
        if (!data) continue
        try { events.push(JSON.parse(data)) } catch { /* not an event of ours: skip it */ }
      }
      return events
    },
  }
}
