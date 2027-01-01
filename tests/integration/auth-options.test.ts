import { beforeEach, describe, expect, it, vi } from 'vitest'
import { FakeAdminAuth, FakeFirestore } from '../helpers/fake-firestore'

const h = vi.hoisted(() => ({ db: null as unknown, auth: null as unknown, accepted: [] as string[], mails: 0 }))
vi.mock('@/lib/firebase-admin', () => ({ adminDb: () => h.db, adminAuth: () => h.auth }))
vi.mock('@/lib/mailer', () => ({ sendPasswordResetCode: async () => {}, sendEmailVerification: async () => { h.mails++ } }))
vi.mock('@/lib/document-permissions', () => ({ autoAcceptPendingInvitations: async (uid: string) => { h.accepted.push(uid) } }))

import { MemoryRateLimitStore, setRateLimitStore } from '@/lib/security/ratelimit'
import { authOptions } from '@/lib/auth-options'

let db: FakeFirestore, auth: FakeAdminAuth
const cb = authOptions.callbacks!
const google = { provider: 'google' } as never

beforeEach(() => {
  db = new FakeFirestore(); auth = new FakeAdminAuth()
  h.db = db; h.auth = auth; h.accepted = []; h.mails = 0
  setRateLimitStore(new MemoryRateLimitStore())
  vi.spyOn(console, 'error').mockImplementation(() => {})
})

describe('signIn callback', () => {
  it('rejects Google identities without a verified email', async () => {
    expect(await cb.signIn!({ account: google, profile: { email_verified: false } } as never)).toBe(false)
    expect(await cb.signIn!({ account: google, profile: {} } as never)).toBe(false)
    expect(await cb.signIn!({ account: google, profile: { email_verified: true } } as never)).toBe(true)
    expect(await cb.signIn!({ account: { provider: 'credentials' } } as never)).toBe(true)
  })
})

describe('jwt callback — account linking', () => {
  it('creates a verified Firebase user for a new Google sign-in', async () => {
    const t = await cb.jwt!({ token: {}, user: { id: 'g', email: 'new@example.com', name: 'N' }, account: google } as never)
    expect(auth.users.get(t.uid as string)).toMatchObject({ email: 'new@example.com', emailVerified: true })
  })
  it('pre-registration takeover: Google sign-in on an unverified password account kills the squatter password and sessions', async () => {
    const squat = await auth.createUser({ email: 'victim@example.com', password: 'attacker-knows-this', emailVerified: false })
    const t = await cb.jwt!({ token: {}, user: { id: 'g', email: 'victim@example.com' }, account: google } as never)
    expect(t.uid).toBe(squat.uid)
    const u = auth.users.get(squat.uid)!
    expect(u.emailVerified).toBe(true)
    expect(u.password).not.toBe('attacker-knows-this')
    expect(auth.revoked).toContain(squat.uid)
  })
  it('leaves an already-verified account untouched', async () => {
    const v = await auth.createUser({ email: 'ok@example.com', password: 'keepme12345', emailVerified: true })
    await cb.jwt!({ token: {}, user: { id: 'g', email: 'ok@example.com' }, account: google } as never)
    expect(auth.users.get(v.uid)!.password).toBe('keepme12345')
    expect(auth.revoked).toHaveLength(0)
  })
})

describe('jwt callback — invitation auto-accept requires a verified email', () => {
  it('unverified credentials user: no auto-accept, verification email sent (once per day)', async () => {
    const u = await auth.createUser({ email: 'u@example.com', password: 'x', emailVerified: false })
    await cb.jwt!({ token: {}, user: { id: u.uid, email: 'u@example.com' }, account: { provider: 'credentials' } } as never)
    await cb.jwt!({ token: {}, user: { id: u.uid, email: 'u@example.com' }, account: { provider: 'credentials' } } as never)
    expect(h.accepted).toHaveLength(0)
    expect(h.mails).toBe(1)
  })
  it('verified user: invitations are accepted', async () => {
    const u = await auth.createUser({ email: 'v@example.com', password: 'x', emailVerified: true })
    await cb.jwt!({ token: {}, user: { id: u.uid, email: 'v@example.com' }, account: { provider: 'credentials' } } as never)
    expect(h.accepted).toEqual([u.uid])
  })
})

describe('credentials authorize — brute force throttle', () => {
  it('stops forwarding to Firebase after 10 attempts per account', async () => {
    const provider = authOptions.providers.find((p) => (p as { id: string }).id === 'credentials') as unknown as {
      options: { authorize: (c: unknown, r: unknown) => Promise<unknown> }
    }
    const fetchMock = vi.fn(async () => new Response('{}', { status: 400 }))
    vi.stubGlobal('fetch', fetchMock)
    for (let i = 0; i < 15; i++) await provider.options.authorize({ email: 'v@example.com', password: `guess${i}` }, { headers: { 'x-forwarded-for': `3.3.3.${i}` } })
    expect(fetchMock).toHaveBeenCalledTimes(10)
    vi.unstubAllGlobals()
  })
})
