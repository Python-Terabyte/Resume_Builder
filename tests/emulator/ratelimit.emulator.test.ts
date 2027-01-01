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

  it('is atomic under concurrency: exactly `limit` of N parallel hits are allowed', async () => {
    const s = store()
    const results = await Promise.all(Array.from({ length: 25 }, () => s.hit(`concurrent-${Date.now()}`, 5, 60_000)))
    expect(results.filter((r) => r.allowed)).toHaveLength(5)
  })

  it('starts a new window after expiry', async () => {
    const s = store()
    const key = `window-${Date.now()}`
    expect((await s.hit(key, 1, 300)).allowed).toBe(true)
    expect((await s.hit(key, 1, 300)).allowed).toBe(false)
    await new Promise((r) => setTimeout(r, 350))
    expect((await s.hit(key, 1, 300)).allowed).toBe(true)
  })
})
