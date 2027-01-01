import { beforeEach, describe, expect, it, vi } from 'vitest'

const h = vi.hoisted(() => ({ session: vi.fn(), sent: [] as Array<{ html: string; subject: string }> }))
vi.mock('next-auth', () => ({ getServerSession: h.session }))
vi.mock('@/lib/auth-options', () => ({ authOptions: {} }))
vi.mock('@/lib/firebase-admin', () => ({ adminDb: () => { throw new Error('x') }, adminAuth: () => ({ getUser: async () => ({ emailVerified: true }) }) }))
vi.mock('resend', () => ({ Resend: class { emails = { send: async (m: { html: string; subject: string }) => { h.sent.push(m); return { error: null } } } } }))

import { enforceRateLimits, getSessionUser, isEmailVerified, readJsonBody } from '@/lib/security/guard'
import { MemoryRateLimitStore, setRateLimitStore } from '@/lib/security/ratelimit'
import { sendContactMessage } from '@/lib/mailer'

beforeEach(() => { setRateLimitStore(new MemoryRateLimitStore()); h.sent = []; process.env.CONTACT_EMAIL = 'inbox@example.com' })

describe('guard', () => {
  it('getSessionUser derives uid only from the server session', async () => {
    h.session.mockResolvedValue(null)
    expect(await getSessionUser()).toBeNull()
    h.session.mockResolvedValue({ user: { email: 'a@b.com' } }) // no id => unauthenticated
    expect(await getSessionUser()).toBeNull()
    h.session.mockResolvedValue({ user: { id: 'u1', email: 'a@b.com' } })
    expect(await getSessionUser()).toMatchObject({ uid: 'u1' })
  })
  it('isEmailVerified reads Firebase, not claims', async () => { expect(await isEmailVerified('u1')).toBe(true) })
  it('readJsonBody rejects bad, oversized and non-object payloads', async () => {
    const mk = (body: string, headers: Record<string, string> = {}) => new Request('http://x', { method: 'POST', body, headers })
    expect((await readJsonBody(mk('{"a":1}'))).ok).toBe(true)
    for (const bad of ['', 'nope', 'null', '[1]', '"s"']) expect((await readJsonBody(mk(bad))).ok).toBe(false)
    const big = await readJsonBody(mk(JSON.stringify({ a: 'x'.repeat(200) })), 100)
    expect(big.ok).toBe(false)
    if (!big.ok) expect(big.res.status).toBe(413)
    const declared = await readJsonBody(mk('{}', { 'content-length': '999999' }), 100)
    expect(declared.ok).toBe(false)
  })
  it('enforceRateLimits returns 429 with Retry-After', async () => {
    const l = [{ key: 'k', limit: 1, windowSec: 60 }]
    expect(await enforceRateLimits(l)).toBeNull()
    const res = await enforceRateLimits(l)
    expect(res!.status).toBe(429)
    expect(Number(res!.headers.get('retry-after'))).toBeGreaterThan(0)
  })
})

describe('mailer HTML injection', () => {
  it('escapes name and email in contact messages and strips header newlines', async () => {
    await sendContactMessage('<img src=x onerror=alert(1)>\nBcc: evil@x.com', 'a"><script>x</script>@b.com', '<b>hi</b>')
    const m = h.sent[0]
    expect(m.html).not.toMatch(/<img|<script|<b>/)
    expect(m.subject).not.toMatch(/[\r\n]/)
  })
})
