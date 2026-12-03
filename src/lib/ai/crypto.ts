import { createCipheriv, createDecipheriv, randomBytes } from 'node:crypto'

// AES-256-GCM for the users' API keys (odd/tasks/ai-assistant.md S1). The master key lives only in the
// server env; the user id is the AAD, so a ciphertext copied to another user's row does not decrypt.
// Stored as `v1:` + base64url(iv | authTag | ciphertext).
const ENV = 'AI_KEY_ENCRYPTION_KEY'
const VERSION = 'v1:'
const IV_BYTES = 12
const TAG_BYTES = 16

let masterKey: Buffer | null | undefined // undefined = not read yet, null = missing or invalid

function key(): Buffer | null {
  if (masterKey !== undefined) return masterKey
  const raw = process.env[ENV]
  masterKey = null
  if (raw) {
    const buf = Buffer.from(raw, 'base64')
    // Buffer.from is lenient with base64: re-encoding catches stray characters and wrong lengths.
    if (buf.length === 32 && buf.toString('base64') === raw.trim()) masterKey = buf
    else console.error(`[ai] ${ENV} must be the base64 of exactly 32 bytes; the assistant is disabled.`)
  }
  return masterKey
}

export function aiConfigured(): boolean {
  return key() !== null
}

function requireKey(): Buffer {
  const k = key()
  if (!k) throw new Error('AI assistant is not configured')
  return k
}

export function encryptApiKey(plain: string, userId: string): string {
  const iv = randomBytes(IV_BYTES)
  const cipher = createCipheriv('aes-256-gcm', requireKey(), iv, { authTagLength: TAG_BYTES })
  cipher.setAAD(Buffer.from(userId))
  const data = Buffer.concat([cipher.update(plain, 'utf8'), cipher.final()])
  return VERSION + Buffer.concat([iv, cipher.getAuthTag(), data]).toString('base64url')
}

/** Throws when the value was tampered with, belongs to another user, or is not a `v1:` value. */
export function decryptApiKey(stored: string, userId: string): string {
  if (!stored.startsWith(VERSION)) throw new Error('Unknown ciphertext version')
  const raw = Buffer.from(stored.slice(VERSION.length), 'base64url')
  if (raw.length < IV_BYTES + TAG_BYTES) throw new Error('Ciphertext too short')
  const decipher = createDecipheriv('aes-256-gcm', requireKey(), raw.subarray(0, IV_BYTES), { authTagLength: TAG_BYTES })
  decipher.setAAD(Buffer.from(userId))
  decipher.setAuthTag(raw.subarray(IV_BYTES, IV_BYTES + TAG_BYTES))
  return Buffer.concat([decipher.update(raw.subarray(IV_BYTES + TAG_BYTES)), decipher.final()]).toString('utf8')
}
