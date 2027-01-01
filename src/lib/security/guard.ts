/**
 * Shared route guards. Every new API route should use these instead of re-implementing
 * session / body / rate-limit checks.
 */
import { NextResponse } from 'next/server'
import { getServerSession } from 'next-auth'
import { authOptions } from '@/lib/auth-options'
import { adminAuth } from '@/lib/firebase-admin'
import { clientIp, rateLimit, retryAfterSeconds, type RateLimitOptions } from './ratelimit'

export interface SessionUser {
  uid: string
  email: string | null
  name: string | null
}

export function jsonError(status: number, message: string, headers?: Record<string, string>) {
  return NextResponse.json({ error: message }, { status, headers })
}

/** Returns the authenticated user, or null. The uid always comes from the server-side session. */
export async function getSessionUser(): Promise<SessionUser | null> {
  const session = await getServerSession(authOptions)
  const uid = session?.user?.id
  if (!uid) return null
  return { uid, email: session.user.email ?? null, name: session.user.name ?? null }
}

/**
 * Authoritative email-verification check against Firebase (never trust JWT claims: they are not
 * revocable and can be stale).
 */
export async function isEmailVerified(uid: string): Promise<boolean> {
  try {
    return (await adminAuth().getUser(uid)).emailVerified === true
  } catch {
    return false
  }
}

/** The user's current email from Firebase, lower-cased, or null if it is missing or not verified. */
export async function verifiedEmail(uid: string): Promise<string | null> {
  try {
    const user = await adminAuth().getUser(uid)
    return user.emailVerified === true && user.email ? user.email.toLowerCase() : null
  } catch {
    return null
  }
}

export type JsonBodyResult<T> = { ok: true; data: T } | { ok: false; res: NextResponse }

/** Reads and parses a JSON object body with a hard size cap. Never throws. */
export async function readJsonBody<T = Record<string, unknown>>(
  req: Request,
  maxBytes = 64 * 1024,
): Promise<JsonBodyResult<T>> {
  const declared = Number(req.headers.get('content-length') ?? '0')
  if (declared > maxBytes) return { ok: false, res: jsonError(413, 'Request body too large.') }
  let text: string
  try {
    text = await req.text()
  } catch {
    return { ok: false, res: jsonError(400, 'Invalid request body.') }
  }
  if (Buffer.byteLength(text, 'utf8') > maxBytes) return { ok: false, res: jsonError(413, 'Request body too large.') }
  try {
    const data = JSON.parse(text) as unknown
    if (data === null || typeof data !== 'object' || Array.isArray(data)) {
      return { ok: false, res: jsonError(400, 'Invalid request body.') }
    }
    return { ok: true, data: data as T }
  } catch {
    return { ok: false, res: jsonError(400, 'Invalid request body.') }
  }
}

/**
 * Applies one or more rate limits; returns a 429 response for the first one exceeded, else null.
 */
export async function enforceRateLimits(
  limits: Array<{ key: string; limit: number; windowSec: number }>,
  opts?: RateLimitOptions,
): Promise<NextResponse | null> {
  for (const l of limits) {
    const r = await rateLimit(l.key, l.limit, l.windowSec, opts)
    if (!r.allowed) {
      return jsonError(429, 'Too many requests. Please wait and try again.', {
        'Retry-After': String(retryAfterSeconds(r)),
      })
    }
  }
  return null
}

export { clientIp }
