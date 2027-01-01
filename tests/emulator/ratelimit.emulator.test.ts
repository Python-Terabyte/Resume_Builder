/**
 * Runs against the Firebase Firestore emulator (needs Java):
 *   npm run test:emulator
 * Skipped automatically when FIRESTORE_EMULATOR_HOST is not set.
 */
import { afterAll, describe, expect, it } from 'vitest'
import { deleteApp, getApps, initializeApp } from 'firebase-admin/app'
import { getFirestore } from 'firebase-admin/firestore'
import { FirestoreRateLimitStore } from '@/lib/security/ratelimit'

const enabled = !!process.env.FIRESTORE_EMULATOR_HOST

describe.skipIf(!enabled)('FirestoreRateLimitStore on the Firestore emulator', () => {
  const app = enabled ? initializeApp({ projectId: 'demo-brandfox' }, 'rl-test') : undefined
  const store = () => new FirestoreRateLimitStore(() => getFirestore(app!))

  afterAll(async () => {
    for (const a of getApps()) if (a.name === 'rl-test') await deleteApp(a)
  })

  it('is atomic under concurrency: a burst never gets more than the limit', async () => {
    const s = store()
    const key = `concurrent-${Date.now()}`
    const hit = () => s.hit(key, 5, 600_000)
    const allowed = (rs: { allowed: boolean }[]) => rs.filter((r) => r.allowed).length

    const burst = allowed(await Promise.all(Array.from({ length: 25 }, hit)))
    expect(burst).toBeLessThanOrEqual(5)

    // On a slow machine some hits lose the lock and are denied early. What is left of the limit must
    // still be there, and no more: that proves every allowed hit was counted exactly once.
    const after = []
    for (let i = 0; i < 6; i++) after.push(await hit())
    expect(burst + allowed(after)).toBe(5)
  }, 90_000)

  it('starts a new window after expiry', async () => {
    const s = store()
    const key = `window-${Date.now()}`
    expect((await s.hit(key, 1, 300)).allowed).toBe(true)
    expect((await s.hit(key, 1, 300)).allowed).toBe(false)
    await new Promise((r) => setTimeout(r, 350))
    expect((await s.hit(key, 1, 300)).allowed).toBe(true)
  })
})
