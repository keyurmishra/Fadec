/*
  Password hashing with PBKDF2-SHA256 from the runtime's Web Crypto.

  Stored format:  pbkdf2-sha256$<iterations>$<salt, base64url>$<hash, base64url>

  100,000 iterations is the most the Cloudflare Workers runtime accepts for
  PBKDF2 (larger counts are refused). Current guidance asks for more, so the
  algorithm and count travel with every hash: when a stronger setting or
  algorithm is adopted, `needsRehash` tells sign-in to upgrade that user's hash
  with the password it has just verified, and nobody has to reset.
*/
import { base64url, fromBase64url, sameBytes } from './crypto'

const ALGORITHM = 'pbkdf2-sha256'
export const PBKDF2_ITERATIONS = 100_000
const SALT_BYTES = 16
const HASH_BITS = 256

export const PASSWORD_MIN_LENGTH = 12
/** Long enough for any passphrase, short enough that hashing it costs nothing extra. */
export const PASSWORD_MAX_LENGTH = 256

async function derive(password: string, salt: Uint8Array<ArrayBuffer>, iterations: number): Promise<Uint8Array> {
  const key = await crypto.subtle.importKey('raw', new TextEncoder().encode(password), 'PBKDF2', false, ['deriveBits'])
  const bits = await crypto.subtle.deriveBits({ name: 'PBKDF2', hash: 'SHA-256', salt, iterations }, key, HASH_BITS)
  return new Uint8Array(bits)
}

export async function hashPassword(password: string, iterations = PBKDF2_ITERATIONS, salt?: Uint8Array<ArrayBuffer>): Promise<string> {
  const useSalt = salt ?? crypto.getRandomValues(new Uint8Array(SALT_BYTES))
  const hash = await derive(password, useSalt, iterations)
  return `${ALGORITHM}$${iterations}$${base64url(useSalt)}$${base64url(hash)}`
}

type Parsed = { iterations: number; salt: Uint8Array<ArrayBuffer>; hash: Uint8Array }

function parse(stored: string): Parsed | null {
  const parts = stored.split('$')
  if (parts.length !== 4 || parts[0] !== ALGORITHM) return null
  const iterations = Number(parts[1])
  if (!Number.isInteger(iterations) || iterations < 1 || iterations > PBKDF2_ITERATIONS) return null
  try {
    return { iterations, salt: fromBase64url(parts[2]), hash: fromBase64url(parts[3]) }
  } catch {
    return null
  }
}

export async function verifyPassword(password: string, stored: string): Promise<boolean> {
  const parsed = parse(stored)
  if (!parsed) return false
  return sameBytes(await derive(password, parsed.salt, parsed.iterations), parsed.hash)
}

/** True when the stored hash uses weaker settings than today's. */
export function needsRehash(stored: string): boolean {
  const parsed = parse(stored)
  return !parsed || parsed.iterations < PBKDF2_ITERATIONS
}

/**
 * Checking an unknown email's attempt against this keeps a wrong email as slow
 * as a wrong password, so timing does not reveal which accounts exist. No
 * password matches it.
 */
export const TIMING_DECOY_HASH = 'pbkdf2-sha256$100000$AAAAAAAAAAAAAAAAAAAAAA$AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA'

/** Field error for a new password, or null when it is acceptable. No composition rules, by design (NIST SP 800-63B). */
export function passwordProblem(password: unknown, email?: string): string | null {
  if (typeof password !== 'string' || password.length === 0) return 'Choose a password.'
  if (password.length < PASSWORD_MIN_LENGTH) return `Use at least ${PASSWORD_MIN_LENGTH} characters.`
  if (password.length > PASSWORD_MAX_LENGTH) return `Use at most ${PASSWORD_MAX_LENGTH} characters.`
  if (email && password.trim().toLowerCase() === email.trim().toLowerCase()) return 'Your password cannot be your email address.'
  return null
}
