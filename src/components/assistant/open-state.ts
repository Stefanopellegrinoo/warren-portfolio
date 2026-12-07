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

/** The control that opened the panel (shell sidebar, phone header, chart bar): it takes the focus back when the panel closes. */
export const assistantOpener: { current: HTMLElement | null } = { current: null }

// Whether an answer is streaming. The panel stays mounted while closed, so the stream goes on; the openers show a dot.
let busy = false
const BUSY_EVENT = 'warren-assistant-busy'
export const isAssistantBusy = () => busy
export function setAssistantBusy(value: boolean) {
  if (busy === value) return
  busy = value
  window.dispatchEvent(new Event(BUSY_EVENT))
}
function subscribeBusy(onChange: () => void) {
  window.addEventListener(BUSY_EVENT, onChange)
  return () => window.removeEventListener(BUSY_EVENT, onChange)
}
export function useAssistantBusy(): boolean {
  return useSyncExternalStore(subscribeBusy, isAssistantBusy, () => false)
}

// The question waiting to be sent (odd/tasks/ai-experience.md T6): an asset's "Preguntar a Warren" or the daily summary's "Preguntar más".
// One at a time: a second ask replaces the first. The panel takes it when it is ready, in a new chat.
let pending: string | null = null
const ASK_EVENT = 'warren-assistant-ask'
export const pendingAssistantQuestion = () => pending
export function clearAssistantQuestion() {
  if (pending === null) return
  pending = null
  window.dispatchEvent(new Event(ASK_EVENT))
}
/** Opens the panel with `text` ready to send. `from`: the control that asked, so the focus returns to it when the panel closes. */
export function askAssistant(text: string, from?: HTMLElement | null) {
  if (from && !read()) assistantOpener.current = from
  pending = text
  write(true)
  window.dispatchEvent(new Event(ASK_EVENT))
}
function subscribeAsk(onChange: () => void) {
  window.addEventListener(ASK_EVENT, onChange)
  return () => window.removeEventListener(ASK_EVENT, onChange)
}
export function useAssistantQuestion(): string | null {
  return useSyncExternalStore(subscribeAsk, pendingAssistantQuestion, () => null)
}
