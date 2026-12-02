'use client'

import { useSyncExternalStore } from 'react'

// Whether the assistant panel is open, remembered on this device (odd/tasks/ai-assistant.md S3).
const KEY = 'warren-assistant-open'
const EVENT = 'warren-assistant-open'
// Session fallback for when localStorage is blocked (private mode), as the menu pin does.
let session: boolean | null = null

function read() {
  if (session !== null) return session
  try { return localStorage.getItem(KEY) === '1' } catch { return false }
}

function write(value: boolean) {
  try { localStorage.setItem(KEY, value ? '1' : '0'); session = null } catch { session = value }
  window.dispatchEvent(new Event(EVENT))
}

function subscribe(onChange: () => void) {
  window.addEventListener(EVENT, onChange)
  return () => window.removeEventListener(EVENT, onChange)
}

/** Closed on the server and on the first client render, then this device's choice. */
export function useAssistantOpen(): [boolean, (open: boolean) => void] {
  return [useSyncExternalStore(subscribe, read, () => false), write]
}
