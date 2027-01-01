/**
 * Small, dependency-free crypto helpers shared by auth flows and (later) the AI gateway.
 * Application independent: nothing in src/lib/security may import BrandFox document/UI code.
 */
import { createHash, createHmac, randomBytes, randomInt, timingSafeEqual } from 'node:crypto'

/** Cryptographically secure numeric one-time code (default 6 digits, no leading zero). */
export function generateOtp(digits = 6): string {
  const min = 10 ** (digits - 1)
  const max = 10 ** digits
  return String(randomInt(min, max))
}

/** Cryptographically secure URL-safe random token (default 256 bits). */
export function generateToken(bytes = 32): string {
  return randomBytes(bytes).toString('base64url')
}

export function sha256Hex(value: string): string {
  return createHash('sha256').update(value).digest('hex')
}

function hmacSecret(): string {
  const secret = process.env.NEXTAUTH_SECRET
  if (!secret) throw new Error('NEXTAUTH_SECRET must be set to derive security hashes.')
  return secret
}

/**
 * Keyed hash, domain-separated by `purpose`. Used to store OTPs / tokens / identifiers so a
 * database read alone does not reveal them.
 */
export function hmacHex(purpose: string, value: string): string {
  return createHmac('sha256', hmacSecret()).update(`${purpose}\u0000${value}`).digest('hex')
}

/** Constant-time string comparison (length differences are not secret here). */
export function safeEqual(a: string, b: string): boolean {
  const ab = Buffer.from(a)
  const bb = Buffer.from(b)
  if (ab.length !== bb.length) return false
  return timingSafeEqual(ab, bb)
}
