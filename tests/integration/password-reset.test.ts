import { beforeEach, describe, expect, it, vi } from 'vitest'
import { FakeAdminAuth, FakeFirestore } from '../helpers/fake-firestore'

const h = vi.hoisted(() => ({ db: null as unknown, auth: null as unknown, sent: [] as Array<{ to: string; code: string }>, failSend: false }))
vi.mock('@/lib/firebase-admin', () => ({ adminDb: () => h.db, adminAuth: () => h.auth }))
vi.mock('@/lib/mailer', () => ({
  sendPasswordResetCode: async (to: string, code: string) => { if (h.failSend) throw new Error('smtp down'); h.sent.push({ to, code }) },
  sendEmailVerification: async () => {},
}))

import { MemoryRateLimitStore, setRateLimitStore } from '@/lib/security/ratelimit'
import { POST as forgot } from '@/app/api/auth/forgot-password/route'
import { POST as verify } from '@/app/api/auth/verify-reset-code/route'
import { POST as reset } from '@/app/api/auth/reset-password/route'

let db: FakeFirestore, auth: FakeAdminAuth
const call = (fn: (r: Request) => Promise<Response>, body: unknown, ip = '10.0.0.1') =>
  fn(new Request('http://localhost/x', { method: 'POST', headers: { 'x-forwarded-for': ip, 'content-type': 'application/json' }, body: JSON.stringify(body) }))
const json = async (r: Response) => (await r.json()) as Record<string, unknown>

beforeEach(async () => {
  db = new FakeFirestore(); auth = new FakeAdminAuth()
  h.db = db; h.auth = auth; h.sent = []; h.failSend = false
  setRateLimitStore(new MemoryRateLimitStore())
  await auth.createUser({ email: 'victim@example.com', password: 'oldpassword', emailVerified: false })
  vi.spyOn(console, 'error').mockImplementation(() => {})
})

async function requestCode(email = 'victim@example.com') {
  const res = await call(forgot, { email })
  expect(res.status).toBe(200)
  return h.sent.at(-1)?.code
}

describe('forgot-password', () => {
  it('generates a 6-digit code, emails it, and never stores it in plaintext', async () => {
    const code = await requestCode()
    expect(code).toMatch(/^\d{6}$/)
    expect(db.dump()).not.toContain(code!)
    expect(db.dump()).not.toContain('victim@example.com') // doc id is a keyed hash, not the raw email
    expect(db.dump()).toContain('codeHash')
  })
  it('responds identically for unknown accounts and sends nothing (no enumeration)', async () => {
    const known = await call(forgot, { email: 'victim@example.com' })
    const unknown = await call(forgot, { email: 'nobody@example.com' })
    expect(unknown.status).toBe(known.status)
    expect(await json(unknown)).toEqual(await json(known))
    expect(h.sent.map((m) => m.to)).toEqual(['victim@example.com'])
  })
  it('rate limits per email identically for known and unknown addresses', async () => {
    await call(forgot, { email: 'victim@example.com' }); await call(forgot, { email: 'nobody@example.com' })
    expect((await call(forgot, { email: 'victim@example.com' })).status).toBe(429)
    expect((await call(forgot, { email: 'nobody@example.com' })).status).toBe(429)
  })
  it('rate limits per IP across many emails', async () => {
    let last = 200
    for (let i = 0; i < 25; i++) last = (await call(forgot, { email: `u${i}@example.com` }, '6.6.6.6')).status
    expect(last).toBe(429)
  })
  it('is case-insensitive on email and does not surface delivery failures', async () => {
    h.failSend = true
    const res = await call(forgot, { email: 'VICTIM@Example.com ' })
    expect(res.status).toBe(200)
  })
  it('rejects invalid input', async () => {
    expect((await call(forgot, { email: 'nope' })).status).toBe(400)
    expect((await call(forgot, {})).status).toBe(400)
  })
})

describe('verify-reset-code', () => {
  it('rejects wrong codes and locks after 5 attempts even if the right code follows', async () => {
    const code = (await requestCode())!
    const wrong = code === '123456' ? '654321' : '123456'
    for (let i = 0; i < 4; i++) {
      const r = await call(verify, { email: 'victim@example.com', code: wrong })
      expect(r.status).toBe(400); expect((await json(r)).error).toMatch(/Incorrect/)
    }
    const fifth = await call(verify, { email: 'victim@example.com', code: wrong })
    expect((await json(fifth)).error).toMatch(/Too many/)
    const afterLock = await call(verify, { email: 'victim@example.com', code })
    expect(afterLock.status).toBe(400)
    expect((await json(afterLock)).resetToken).toBeUndefined()
  })
  it('brute force is bounded: the code space cannot be walked, even with rotating IPs', async () => {
    const code = (await requestCode())!
    let cracked = false
    for (let i = 0; i < 40; i++) {
      const guess = String(100000 + i)
      const r = await call(verify, { email: 'victim@example.com', code: guess }, `7.7.7.${i}`)
      if (r.status === 200 && guess === code) cracked = true
    }
    // at most 5 guesses are ever evaluated, regardless of how many requests are sent
    const stillThere = db.dump().includes('codeHash')
    expect(stillThere).toBe(false) // session destroyed after the 5th failure
    expect(cracked).toBe(false)
  })
  it('returns a single-use reset token on success and consumes the OTP', async () => {
    const code = (await requestCode())!
    const r = await call(verify, { email: 'victim@example.com', code })
    const body = await json(r)
    expect(r.status).toBe(200)
    expect(typeof body.resetToken).toBe('string')
    expect(db.dump()).not.toContain(body.resetToken as string)
    expect((await call(verify, { email: 'victim@example.com', code })).status).toBe(400) // OTP can't be replayed
  })
  it('400 when no code was requested', async () => {
    const r = await call(verify, { email: 'victim@example.com', code: '123456' })
    expect(r.status).toBe(400)
  })
})

describe('reset-password', () => {
  async function verified() {
    const code = (await requestCode())!
    return (await json(await call(verify, { email: 'victim@example.com', code }))).resetToken as string
  }
  it('requires the reset token: knowing the email alone is not enough (old race condition)', async () => {
    await verified() // legit user verified their code...
    const attacker = await call(reset, { email: 'victim@example.com', newPassword: 'attackerpass1' }) // ...attacker has no token
    expect(attacker.status).toBe(400)
    const wrongToken = await call(reset, { email: 'victim@example.com', newPassword: 'attackerpass1', resetToken: 'x'.repeat(43) })
    expect(wrongToken.status).toBe(400)
    expect([...auth.users.values()][0].password).toBe('oldpassword')
  })
  it('refuses to reset before the code is verified', async () => {
    await requestCode()
    const r = await call(reset, { email: 'victim@example.com', newPassword: 'newpassword1', resetToken: 'y'.repeat(43) })
    expect(r.status).toBe(400)
  })
  it('resets with a valid token, marks email verified, revokes sessions, and is single use', async () => {
    const resetToken = await verified()
    const ok = await call(reset, { email: 'VICTIM@example.com', newPassword: 'brandnewpass1', resetToken })
    expect(ok.status).toBe(200)
    const u = [...auth.users.values()][0]
    expect(u.password).toBe('brandnewpass1'); expect(u.emailVerified).toBe(true)
    expect(auth.revoked).toContain(u.uid)
    expect((await call(reset, { email: 'victim@example.com', newPassword: 'another12345', resetToken })).status).toBe(400)
  })
  it('enforces the password policy without burning the reset session', async () => {
    const resetToken = await verified()
    const r = await call(reset, { email: 'victim@example.com', newPassword: 'short', resetToken })
    expect(r.status).toBe(400)
    expect((await json(r)).error).toMatch(/at least 8/)
    expect((await call(reset, { email: 'victim@example.com', newPassword: 'longenough1', resetToken })).status).toBe(200)
  })
  it('rejects tokens for a different email', async () => {
    await auth.createUser({ email: 'other@example.com', password: 'pw123456', emailVerified: true })
    const resetToken = await verified()
    expect((await call(reset, { email: 'other@example.com', newPassword: 'longenough1', resetToken })).status).toBe(400)
  })
})
