/**
 * Distributed rate limiting behind a small interface.
 *
 * Default backend: Firestore fixed-window counters (no new infrastructure). Swap in a Redis/KV
 * backend with setRateLimitStore() once the production host is confirmed. Firestore documents
 * written here carry an `expiresAt` field: configure a Firestore TTL policy on it.
 */
import { adminDb } from '@/lib/firebase-admin'
import { hmacHex } from './crypto'

export interface RateLimitResult {
  allowed: boolean
  limit: number
  remaining: number
  /** epoch ms when the current window ends */
  resetAt: number
}

export interface RateLimitStore {
  hit(key: string, limit: number, windowMs: number): Promise<RateLimitResult>
}

/** In-process store: tests and local development only (not shared across instances). */
export class MemoryRateLimitStore implements RateLimitStore {
  private buckets = new Map<string, { count: number; windowStart: number }>()
  constructor(private now: () => number = Date.now) {}

  async hit(key: string, limit: number, windowMs: number): Promise<RateLimitResult> {
    const now = this.now()
    const b = this.buckets.get(key)
    if (!b || now - b.windowStart >= windowMs) {
      this.buckets.set(key, { count: 1, windowStart: now })
      return { allowed: true, limit, remaining: limit - 1, resetAt: now + windowMs }
    }
    if (b.count >= limit) return { allowed: false, limit, remaining: 0, resetAt: b.windowStart + windowMs }
    b.count += 1
    return { allowed: true, limit, remaining: limit - b.count, resetAt: b.windowStart + windowMs }
  }
}

/** gRPC status of a transaction that lost the fight for its document lock. */
const GRPC_ABORTED = 10

type DbGetter = () => FirebaseFirestore.Firestore

export class FirestoreRateLimitStore implements RateLimitStore {
  constructor(private db: DbGetter = adminDb, private collection = 'rateLimits') {}

  async hit(key: string, limit: number, windowMs: number): Promise<RateLimitResult> {
    const db = this.db()
    const ref = db.collection(this.collection).doc(hmacHex('ratelimit', key))
    const count = db.runTransaction(async (tx): Promise<RateLimitResult> => {
      const now = Date.now()
      const snap = await tx.get(ref)
      const data = snap.data() as { count: number; windowStart: number } | undefined
      if (!data || now - data.windowStart >= windowMs) {
        tx.set(ref, { count: 1, windowStart: now, expiresAt: new Date(now + windowMs * 2) })
        return { allowed: true, limit, remaining: limit - 1, resetAt: now + windowMs }
      }
      if (data.count >= limit) {
        return { allowed: false, limit, remaining: 0, resetAt: data.windowStart + windowMs }
      }
      tx.update(ref, { count: data.count + 1 })
      return { allowed: true, limit, remaining: limit - data.count - 1, resetAt: data.windowStart + windowMs }
    })
    // Lock contention means a flood on this very key, not an outage: deny it here. Thrown, it would
    // reach `failOpen` callers (sign-in) as a store error and let the whole flood through.
    return count.catch((err) => {
      if (err?.code !== GRPC_ABORTED) throw err
      return { allowed: false, limit, remaining: 0, resetAt: Date.now() + 1000 }
    })
  }
}

let store: RateLimitStore | null = null

export function setRateLimitStore(next: RateLimitStore | null) {
  store = next
}

export function getRateLimitStore(): RateLimitStore {
  if (!store) store = new FirestoreRateLimitStore()
  return store
}

export interface RateLimitOptions {
  /** If the backing store is unavailable: true = allow the request, false (default) = deny. */
  failOpen?: boolean
}

export async function rateLimit(
  key: string,
  limit: number,
  windowSec: number,
  opts: RateLimitOptions = {},
): Promise<RateLimitResult> {
  try {
    return await getRateLimitStore().hit(key, limit, windowSec * 1000)
  } catch (err) {
    console.error('[ratelimit] store error:', (err as Error)?.message)
    if (opts.failOpen) return { allowed: true, limit, remaining: limit, resetAt: Date.now() + windowSec * 1000 }
    return { allowed: false, limit, remaining: 0, resetAt: Date.now() + windowSec * 1000 }
  }
}

/**
 * Best-effort client IP. X-Forwarded-For / X-Real-IP are only trustworthy behind a proxy that
 * overwrites them (confirm with the hosting provider); otherwise attackers can rotate the value.
 * Per-identity limits (email / uid) are therefore always applied in addition to per-IP limits.
 */
export function clientIp(headers: Headers): string {
  const fwd = headers.get('x-forwarded-for')
  if (fwd) return fwd.split(',')[0]!.trim() || 'unknown'
  return headers.get('x-real-ip')?.trim() || 'unknown'
}

export function retryAfterSeconds(result: RateLimitResult): number {
  return Math.max(1, Math.ceil((result.resetAt - Date.now()) / 1000))
}
