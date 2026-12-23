/**
 * The only file that touches encryption. It uses the browser's own WebCrypto:
 * PBKDF2-SHA256 to turn a passcode into a key, and AES-256-GCM to seal data.
 * GCM also detects tampering, so a changed byte fails to open.
 */

/** OWASP's floor for PBKDF2-SHA256. It makes every guess at the passcode slow. */
export const ROUNDS = 600_000

export interface Sealed {
  iv: Uint8Array
  data: Uint8Array
}

export const canEncrypt = () => !!globalThis.crypto?.subtle

export const randomBytes = (n: number) => crypto.getRandomValues(new Uint8Array(n))
const utf8 = (text: string) => new TextEncoder().encode(text)

export async function keyFromSecret(secret: string, salt: Uint8Array, rounds = ROUNDS): Promise<CryptoKey> {
  const base = await crypto.subtle.importKey('raw', utf8(secret.normalize('NFKC')), 'PBKDF2', false, ['deriveKey'])
  return crypto.subtle.deriveKey(
    { name: 'PBKDF2', hash: 'SHA-256', salt: salt as BufferSource, iterations: rounds },
    base,
    { name: 'AES-GCM', length: 256 },
    false,
    ['encrypt', 'decrypt'],
  )
}

/**
 * Phone keyboards slip in a space at the end, or two between words. New passcodes are kept without
 * those, and opening tries what was typed first, then the tidy form.
 */
export const tidyPasscode = (typed: string) => typed.trim().replace(/\s+/g, ' ')
export const passcodeForms = (typed: string) => [...new Set([typed, tidyPasscode(typed)])]

/** The key can be used but never read back out, even by the app's own code. */
export const importDataKey = (raw: Uint8Array) =>
  crypto.subtle.importKey('raw', raw as BufferSource, 'AES-GCM', false, ['encrypt', 'decrypt'])

/** `label` ties the data to its place, so a sealed record can't be swapped for another one. */
export async function seal(key: CryptoKey, bytes: Uint8Array, label: string): Promise<Sealed> {
  const iv = randomBytes(12)
  const data = await crypto.subtle.encrypt(
    { name: 'AES-GCM', iv: iv as BufferSource, additionalData: utf8(label) },
    key,
    bytes as BufferSource,
  )
  return { iv, data: new Uint8Array(data) }
}

export async function unseal(key: CryptoKey, sealed: Sealed, label: string): Promise<Uint8Array> {
  return new Uint8Array(
    await crypto.subtle.decrypt(
      { name: 'AES-GCM', iv: sealed.iv as BufferSource, additionalData: utf8(label) },
      key,
      sealed.data as BufferSource,
    ),
  )
}

/* One value and its pictures, packed into bytes: a length, the JSON, then each picture in turn. */

interface PackedBlob {
  $blob: number
  type: string
  size: number
}

const SAFE_TYPES = ['image/jpeg', 'image/png', 'image/webp', 'application/pdf']

export async function toBytes(value: unknown): Promise<Uint8Array> {
  const blobs: Blob[] = []
  const json = utf8(
    JSON.stringify(value, (_, v) =>
      v instanceof Blob ? ({ $blob: blobs.push(v) - 1, type: v.type, size: v.size } satisfies PackedBlob) : v,
    ),
  )
  const out = new Uint8Array(4 + json.length + blobs.reduce((n, b) => n + b.size, 0))
  new DataView(out.buffer).setUint32(0, json.length)
  out.set(json, 4)
  let at = 4 + json.length
  for (const blob of blobs) {
    out.set(new Uint8Array(await blob.arrayBuffer()), at)
    at += blob.size
  }
  return out
}

export function fromBytes<T>(bytes: Uint8Array): T {
  const length = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength).getUint32(0)
  let at = 4 + length
  return JSON.parse(new TextDecoder().decode(bytes.subarray(4, at)), (_, v) => {
    if (!v || typeof v !== 'object' || typeof (v as PackedBlob).$blob !== 'number') return v
    const { type, size } = v as PackedBlob
    if (!SAFE_TYPES.includes(type) || at + size > bytes.length) throw new Error('Damaged data')
    const blob = new Blob([bytes.slice(at, at + size)], { type })
    at += size
    return blob
  }) as T
}

export const toBase64 = (bytes: Uint8Array): string => {
  let raw = ''
  for (let i = 0; i < bytes.length; i += 0x8000) raw += String.fromCharCode(...bytes.subarray(i, i + 0x8000))
  return btoa(raw)
}
export const fromBase64 = (text: string): Uint8Array => Uint8Array.from(atob(text), (c) => c.charCodeAt(0))

/* Recovery code: 128 random bits, written without the letters people mix up (I, L, O, U). */

const ALPHABET = '0123456789ABCDEFGHJKMNPQRSTVWXYZ'

export function newRecoveryCode(): string {
  let bits = 0n
  for (const b of randomBytes(16)) bits = (bits << 8n) | BigInt(b)
  let code = ''
  for (let i = 0; i < 26; i++) {
    code = ALPHABET[Number(bits & 31n)]! + code
    bits >>= 5n
  }
  return code.match(/.{1,5}/g)!.join('-')
}

export const cleanRecoveryCode = (typed: string) =>
  typed.toUpperCase().replace(/[^0-9A-Z]/g, '').replace(/[IL]/g, '1').replace(/O/g, '0')

/* Passcode rules */

const COMMON = /pass(word|code)|qwerty|warranty|letmein|welcome|iloveyou|abcdef|012345|123456|987654/i

/** Says what is wrong with a new passcode, or null when it is good enough. */
export function passcodeProblem(typed: string): string | null {
  const passcode = tidyPasscode(typed)
  if (passcode.length < 10) return 'Use at least 10 characters. Three random words work well.'
  if (/^\d+$/.test(passcode)) return 'Numbers alone are quick to guess. Add some letters.'
  if (new Set(passcode.toLowerCase()).size < 5) return 'This repeats too much. Mix in more letters.'
  if (COMMON.test(passcode)) return 'This holds a very common password. Pick something else.'
  return null
}
