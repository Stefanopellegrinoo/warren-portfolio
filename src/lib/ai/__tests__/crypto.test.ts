// @vitest-environment node
// odd/tasks/ai-assistant.md S1: the API key is stored AES-256-GCM encrypted, bound to the user id,
// with a master key from AI_KEY_ENCRYPTION_KEY; without a valid master key the assistant is "not configured".
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { randomBytes } from 'node:crypto'

const KEY = randomBytes(32).toString('base64')
const KEY_ENV = 'AI_KEY_ENCRYPTION_KEY'

// The master key is parsed once per module instance, so each test loads a fresh one.
async function load(env: string | undefined) {
  if (env === undefined) delete process.env[KEY_ENV]
  else process.env[KEY_ENV] = env
  vi.resetModules()
  return import('../crypto')
}

beforeEach(() => vi.spyOn(console, 'error').mockImplementation(() => {}))
afterEach(() => {
  vi.restoreAllMocks()
  delete process.env[KEY_ENV]
})

describe('with a valid master key', () => {
  it('is configured and decrypts what it encrypted', async () => {
    const c = await load(KEY)
    expect(c.aiConfigured()).toBe(true)
    const stored = c.encryptApiKey('sk-ant-secret-123', 'user-1')
    expect(c.decryptApiKey(stored, 'user-1')).toBe('sk-ant-secret-123')
  })

  it('stores v1:<base64url(iv|tag|ciphertext)> and never the plain key', async () => {
    const c = await load(KEY)
    const stored = c.encryptApiKey('sk-ant-secret-123', 'user-1')
    expect(stored).toMatch(/^v1:[A-Za-z0-9_-]+$/)
    const raw = Buffer.from(stored.slice(3), 'base64url')
    expect(raw.length).toBe(12 + 16 + Buffer.byteLength('sk-ant-secret-123'))
    expect(stored).not.toContain('sk-ant-secret-123')
    expect(raw.toString('utf8')).not.toContain('sk-ant-secret-123')
  })

  it('gives a different ciphertext on every call (random IV)', async () => {
    const c = await load(KEY)
    expect(c.encryptApiKey('same', 'user-1')).not.toBe(c.encryptApiKey('same', 'user-1'))
  })

  it('round-trips non-ASCII text', async () => {
    const c = await load(KEY)
    expect(c.decryptApiKey(c.encryptApiKey('clave-ñandú-🔑', 'u'), 'u')).toBe('clave-ñandú-🔑')
  })

  it('refuses to decrypt for another user', async () => {
    const c = await load(KEY)
    const stored = c.encryptApiKey('secret', 'user-1')
    expect(() => c.decryptApiKey(stored, 'user-2')).toThrow()
  })

  it('refuses a tampered ciphertext, tag, IV, an unknown version or garbage', async () => {
    const c = await load(KEY)
    const stored = c.encryptApiKey('secret', 'user-1')
    const raw = Buffer.from(stored.slice(3), 'base64url')
    for (const at of [0, 12, raw.length - 1]) {
      const bad = Buffer.from(raw)
      bad[at] ^= 1
      expect(() => c.decryptApiKey('v1:' + bad.toString('base64url'), 'user-1')).toThrow()
    }
    expect(() => c.decryptApiKey('v2:' + stored.slice(3), 'user-1')).toThrow()
    expect(() => c.decryptApiKey('v1:abc', 'user-1')).toThrow()
    expect(() => c.decryptApiKey('', 'user-1')).toThrow()
  })

  it('refuses to decrypt with a different master key', async () => {
    const stored = (await load(KEY)).encryptApiKey('secret', 'user-1')
    const other = await load(randomBytes(32).toString('base64'))
    expect(() => other.decryptApiKey(stored, 'user-1')).toThrow()
  })
})

describe('without a usable master key', () => {
  it('a missing variable is not configured and logs nothing', async () => {
    const c = await load(undefined)
    expect(c.aiConfigured()).toBe(false)
    expect(console.error).not.toHaveBeenCalled()
    expect(() => c.encryptApiKey('x', 'u')).toThrow()
  })

  it.each([
    ['not base64 of 32 bytes', 'hola'],
    ['31 bytes', randomBytes(31).toString('base64')],
    ['33 bytes', randomBytes(33).toString('base64')],
    ['empty', ''],
  ])('%s is not configured, logs once and does not repeat the log', async (_, value) => {
    const c = await load(value)
    expect(c.aiConfigured()).toBe(false)
    expect(c.aiConfigured()).toBe(false)
    expect(() => c.encryptApiKey('x', 'u')).toThrow()
    if (value !== '') expect(console.error).toHaveBeenCalledTimes(1)
    for (const call of vi.mocked(console.error).mock.calls) expect(JSON.stringify(call)).not.toContain(value || '\u0000')
  })

  it('memoizes the first read: the variable changing later does not matter', async () => {
    const c = await load(KEY)
    expect(c.aiConfigured()).toBe(true) // parsed lazily, on this first call
    process.env[KEY_ENV] = 'broken'
    expect(c.aiConfigured()).toBe(true)
    expect(console.error).not.toHaveBeenCalled()
  })
})
