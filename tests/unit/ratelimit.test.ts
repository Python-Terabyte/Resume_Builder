import { beforeEach, describe, expect, it, vi } from 'vitest'
import { FakeFirestore } from '../helpers/fake-firestore'

vi.mock('@/lib/firebase-admin', () => ({ adminDb: () => { throw new Error('unused') } }))

import {
  FirestoreRateLimitStore, MemoryRateLimitStore, clientIp, rateLimit, setRateLimitStore, retryAfterSeconds,
} from '@/lib/security/ratelimit'

describe('MemoryRateLimitStore', () => {
  it('allows up to the limit then blocks, then resets after the window', async () => {
    let now = 1_000
    const s = new MemoryRateLimitStore(() => now)
    for (let i = 0; i < 3; i++) expect((await s.hit('k', 3, 1000)).allowed).toBe(true)
    expect((await s.hit('k', 3, 1000)).allowed).toBe(false)
    expect((await s.hit('other', 3, 1000)).allowed).toBe(true) // keys are independent
    now += 1000
    expect((await s.hit('k', 3, 1000)).allowed).toBe(true)
  })
})

describe('FirestoreRateLimitStore', () => {
  it('counts per hashed key and never stores the raw key', async () => {
    const db = new FakeFirestore()
    const s = new FirestoreRateLimitStore(() => db as never)
    expect((await s.hit('user@example.com', 2, 60_000)).allowed).toBe(true)
    expect((await s.hit('user@example.com', 2, 60_000)).allowed).toBe(true)
    expect((await s.hit('user@example.com', 2, 60_000)).allowed).toBe(false)
    expect(db.dump()).not.toContain('user@example.com')
    expect(db.dump()).toContain('expiresAt')
  })
})

describe('rateLimit()', () => {
  beforeEach(() => setRateLimitStore(null))
  it('denies on lock contention even when failing open, but still fails open on an outage', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {})
    const failing = (code: number) => new FirestoreRateLimitStore(() => ({
      collection: () => ({ doc: () => ({}) }),
      runTransaction: async () => { throw Object.assign(new Error('x'), { code }) },
    }) as never)
    setRateLimitStore(failing(10)) // ABORTED: Transaction lock timeout
    expect((await rateLimit('k', 5, 60, { failOpen: true })).allowed).toBe(false)
    setRateLimitStore(failing(14)) // UNAVAILABLE
    expect((await rateLimit('k', 5, 60, { failOpen: true })).allowed).toBe(true)
  })
  it('fails closed by default and open when asked', async () => {
    setRateLimitStore({ hit: async () => { throw new Error('down') } })
    vi.spyOn(console, 'error').mockImplementation(() => {})
    expect((await rateLimit('k', 1, 60)).allowed).toBe(false)
    expect((await rateLimit('k', 1, 60, { failOpen: true })).allowed).toBe(true)
  })
  it('computes retry-after', () => {
    expect(retryAfterSeconds({ allowed: false, limit: 1, remaining: 0, resetAt: Date.now() + 30_500 })).toBe(31)
  })
})

describe('clientIp', () => {
  it('prefers the first forwarded address', () => {
    expect(clientIp(new Headers({ 'x-forwarded-for': '1.2.3.4, 5.6.7.8' }))).toBe('1.2.3.4')
    expect(clientIp(new Headers({ 'x-real-ip': '9.9.9.9' }))).toBe('9.9.9.9')
    expect(clientIp(new Headers())).toBe('unknown')
  })
})
