import { beforeEach, describe, expect, it, vi } from 'vitest'
import { FakeAdminAuth, FakeFirestore } from '../helpers/fake-firestore'

const h = vi.hoisted(() => ({ db: null as unknown, auth: null as unknown, links: [] as Array<{ to: string; link: string }>, accepted: [] as string[] }))
vi.mock('@/lib/firebase-admin', () => ({ adminDb: () => h.db, adminAuth: () => h.auth }))
vi.mock('@/lib/mailer', () => ({
  sendPasswordResetCode: async () => {},
  sendEmailVerification: async (to: string, link: string) => { h.links.push({ to, link }) },
}))
vi.mock('@/lib/document-permissions', () => ({ autoAcceptPendingInvitations: async (uid: string) => { h.accepted.push(uid) } }))

import { MemoryRateLimitStore, setRateLimitStore } from '@/lib/security/ratelimit'
import { POST as signup } from '@/app/api/auth/signup/route'
import { GET as verifyLink } from '@/app/api/auth/verify-email/route'
import { consumeEmailVerificationToken, createEmailVerificationToken } from '@/lib/email-verification'

let db: FakeFirestore, auth: FakeAdminAuth
const post = (body: unknown, ip = '1.1.1.1') =>
  signup(new Request('http://localhost/api/auth/signup', { method: 'POST', headers: { 'x-forwarded-for': ip }, body: JSON.stringify(body) }))
const tokenFrom = (link: string) => new URL(link).searchParams.get('token')!

beforeEach(() => {
  db = new FakeFirestore(); auth = new FakeAdminAuth()
  h.db = db; h.auth = auth; h.links = []; h.accepted = []
  setRateLimitStore(new MemoryRateLimitStore())
  process.env.NEXTAUTH_URL = 'https://app.test'
  vi.spyOn(console, 'error').mockImplementation(() => {})
})

describe('signup', () => {
  it('creates an UNVERIFIED account with a normalized email and sends a verification link', async () => {
    const res = await post({ email: ' New@Example.com ', password: 'password123', name: 'N' })
    expect(res.status).toBe(200)
    const u = [...auth.users.values()][0]
    expect(u.email).toBe('new@example.com'); expect(u.emailVerified).toBe(false)
    expect(h.links).toHaveLength(1)
    expect(h.links[0].link.startsWith('https://app.test/api/auth/verify-email?token=')).toBe(true)
    expect(db.dump()).not.toContain(tokenFrom(h.links[0].link)) // token stored only as a hash
  })
  it('enforces the password policy and email format', async () => {
    expect((await post({ email: 'a@b.com', password: '1234567' })).status).toBe(400)
    expect((await post({ email: 'bad', password: 'password123' })).status).toBe(400)
    expect((await post({})).status).toBe(400)
    expect(auth.users.size).toBe(0)
  })
  it('reports duplicates but hides unexpected internals', async () => {
    await post({ email: 'dup@example.com', password: 'password123' })
    const dup = await post({ email: 'dup@example.com', password: 'password123' })
    expect((await dup.json()).error).toMatch(/already exists/)
    auth.createUser = async () => { throw Object.assign(new Error('internal firebase detail xyz'), { code: 'auth/internal-error' }) }
    const res = await post({ email: 'x@example.com', password: 'password123' })
    expect(JSON.stringify(await res.json())).not.toContain('xyz')
  })
  it('rate limits per IP', async () => {
    let last = 200
    for (let i = 0; i < 12; i++) last = (await post({ email: `u${i}@example.com`, password: 'password123' }, '9.9.9.9')).status
    expect(last).toBe(429)
  })
  it('fails closed (no half-created account) when the limiter is down', async () => {
    setRateLimitStore({ hit: async () => { throw new Error('down') } })
    expect((await post({ email: 'a@example.com', password: 'password123' })).status).toBe(429)
    expect(auth.users.size).toBe(0)
  })
})

describe('email verification', () => {
  it('verifies via the emailed link, accepts invitations, and is single use', async () => {
    await post({ email: 'v@example.com', password: 'password123' })
    const token = tokenFrom(h.links[0].link)
    const res = await verifyLink(new Request(`http://localhost/api/auth/verify-email?token=${token}`))
    expect(res.headers.get('location')).toContain('/login?verified=1')
    expect([...auth.users.values()][0].emailVerified).toBe(true)
    expect(h.accepted).toHaveLength(1)
    const again = await verifyLink(new Request(`http://localhost/api/auth/verify-email?token=${token}`))
    expect(again.headers.get('location')).toContain('verified=0')
  })
  it('rejects garbage, expired, and email-changed tokens without verifying', async () => {
    const u = await auth.createUser({ email: 'e@example.com', password: 'x', emailVerified: false })
    expect(await consumeEmailVerificationToken('garbage')).toBe(false)
    const t1 = await createEmailVerificationToken(u.uid, 'e@example.com')
    for (const [k, v] of db.store) if (k.startsWith('emailVerifications/')) db.store.set(k, { ...v, expiresAt: { toMillis: () => Date.now() - 1 } })
    expect(await consumeEmailVerificationToken(t1)).toBe(false)
    const t2 = await createEmailVerificationToken(u.uid, 'old@example.com') // email no longer matches the account
    expect(await consumeEmailVerificationToken(t2)).toBe(false)
    expect(auth.users.get(u.uid)!.emailVerified).toBe(false)
    expect(h.accepted).toHaveLength(0)
  })
})
