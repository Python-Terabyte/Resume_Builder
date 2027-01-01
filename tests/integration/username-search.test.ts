import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { NextRequest } from 'next/server'

const h = vi.hoisted(() => ({ session: vi.fn(), verified: true, fetch: vi.fn(), db: null as unknown, emails: {} as Record<string, string> }))
vi.mock('next-auth', () => ({ getServerSession: h.session }))
vi.mock('@/lib/auth-options', () => ({ authOptions: {} }))
vi.mock('@/lib/firebase-admin', () => ({
  adminDb: () => { if (!h.db) throw new Error('no db'); return h.db },
  adminAuth: () => ({ getUser: async (uid: string) => ({ email: h.emails[uid], emailVerified: h.verified }) }),
}))

import { FakeFirestore } from '../helpers/fake-firestore'
import { POST as admin } from '@/app/api/admin/search-users/route'
import { MemoryRateLimitStore, setRateLimitStore } from '@/lib/security/ratelimit'
import { openJob, signJob } from '@/lib/username-search'
import { GET, POST } from '@/app/api/username-search/route'
import { POST as events } from '@/app/api/username-search/events/route'
import { POST as stop } from '@/app/api/username-search/stop/route'
import { POST as report } from '@/app/api/username-search/report/route'

const JOB = 'a'.repeat(32)
const req = (body: unknown) => new NextRequest('http://localhost/api/username-search', { method: 'POST', body: JSON.stringify(body) })
const enabled = async () => (await (await GET()).json()).enabled
const calls = () => h.fetch.mock.calls.map((c) => String(c[0]))

beforeEach(() => {
  vi.stubEnv('NODE_ENV', 'production')
  vi.stubEnv('MAIGRET_URL', 'http://maigret.test/')
  vi.stubEnv('ADMIN_EMAIL', 'Owner@Example.com')
  h.db = new FakeFirestore()
  h.emails = { u1: 'owner@example.com', u2: 'friend@example.com' }
  vi.stubEnv('MAIGRET_WEB_PASSWORD', 'pw')
  vi.stubGlobal('fetch', h.fetch)
  vi.spyOn(console, 'error').mockImplementation(() => {})
  setRateLimitStore(new MemoryRateLimitStore())
  h.verified = true
  h.session.mockResolvedValue({ user: { id: 'u1', email: 'owner@example.com' } })
  h.fetch.mockReset().mockImplementation(async (url: string) => {
    if (url.includes('/events')) return Response.json({ events: [{ type: 'done' }], next: 4, more: false, progress: { checked: 1, total: 1 } })
    if (url.endsWith('/api/scan')) return Response.json({ job_id: JOB })
    if (url.includes('/reports/')) return new Response('<script>x</script>', { headers: { 'Content-Type': 'text/html' } })
    return new Response('<input name="csrf_token" value="tok">', { headers: { 'Set-Cookie': 'session=s; HttpOnly' } })
  })
})
afterEach(() => { vi.unstubAllEnvs(); vi.unstubAllGlobals() })

describe('access', () => {
  const as = (id: string) => h.session.mockResolvedValue({ user: { id, email: h.emails[id] } })
  const manage = async (body: unknown) => { const r = await admin(req(body)); return { status: r.status, ...(await r.json()) } }

  it('the admin gives and takes away access, effective at once', async () => {
    as('u2')
    expect(await enabled()).toBe(false)
    as('u1')
    const added = await manage({ action: 'add', email: ' Friend@Example.com ' })
    expect(added.users).toEqual([{ email: 'friend@example.com', addedAt: expect.any(Number) }])
    as('u2')
    expect(await (await GET()).json()).toEqual({ enabled: true, admin: false })
    as('u1')
    expect((await manage({ action: 'remove', email: 'friend@example.com' })).users).toEqual([])
    as('u2')
    expect(await enabled()).toBe(false)
  })
  it('only the admin can manage the list, also when others have search access', async () => {
    as('u1')
    await manage({ action: 'add', email: 'friend@example.com' })
    as('u2')
    for (const action of ['list', 'add', 'remove']) expect((await manage({ action, email: 'x@example.com' })).status).toBe(403)
    h.session.mockResolvedValue(null)
    expect((await manage({ action: 'list' })).status).toBe(403)
  })
  it('trusts the verified Firebase email, not the session', async () => {
    h.session.mockResolvedValue({ user: { id: 'u2', email: 'owner@example.com' } })
    expect((await manage({ action: 'list' })).status).toBe(403)
    as('u1')
    h.verified = false
    expect(await (await GET()).json()).toEqual({ enabled: false, admin: false })
    expect((await manage({ action: 'list' })).status).toBe(403)
  })
  it('has no admin when ADMIN_EMAIL is empty, and denies when the list cannot be read', async () => {
    vi.stubEnv('ADMIN_EMAIL', '')
    expect((await manage({ action: 'list' })).status).toBe(403)
    h.db = null
    expect(await enabled()).toBe(false)
  })
  it('rejects bad input', async () => {
    expect((await manage({ action: 'add', email: 'nope' })).status).toBe(400)
    expect((await manage({ action: 'drop' })).status).toBe(400)
  })
  it('guards every route', async () => {
    h.session.mockResolvedValue(null)
    for (const route of [POST, events, stop, report]) expect((await route(req({ usernames: 'x' }))).status).toBe(403)
    expect(h.fetch).not.toHaveBeenCalled()
  })
})

describe('search', () => {
  it('starts a background scan with CSRF and password, and returns a signed job id', async () => {
    const res = await POST(req({ usernames: 'alice, bob alice', allSites: true }))
    expect(res.status).toBe(200)
    expect(await res.json()).toEqual({ job: signJob('u1', JOB) })
    const [, init] = h.fetch.mock.calls.find((c) => String(c[0]).endsWith('/api/scan'))!
    expect(Object.fromEntries(init.body)).toEqual({ usernames: 'alice bob', background: '1', mode: 'full', csrf_token: 'tok' })
    expect(init.headers.get('cookie')).toBe('session=s')
    expect(init.headers.get('authorization')).toMatch(/^Basic /)
  })
  it('searches only the chosen sites, and only known ones', async () => {
    expect((await POST(req({ usernames: 'a', sites: ['GitHub', 'DEV Community', 'GitHub'] }))).status).toBe(200)
    const [, init] = h.fetch.mock.calls.find((c) => String(c[0]).endsWith('/api/scan'))!
    expect(init.body.getAll('sites')).toEqual(['GitHub', 'DEV Community'])
    for (const sites of [[], ['Nope'], 'GitHub', [1], null]) expect((await POST(req({ usernames: 'a', sites }))).status).toBe(400)
  })
  it('rejects empty, too many and too long names, and rate limits', async () => {
    for (const usernames of ['', 'a b c d e f', 'x'.repeat(101), 7]) expect((await POST(req({ usernames }))).status).toBe(400)
    for (let i = 0; i < 5; i++) expect((await POST(req({ usernames: 'a' }))).status).toBe(200)
    expect((await POST(req({ usernames: 'a' }))).status).toBe(429)
  })
  it('accepts an address and password pasted with spaces or without https://', async () => {
    vi.stubEnv('MAIGRET_URL', ' maigret.test/ ')
    vi.stubEnv('MAIGRET_WEB_PASSWORD', ' pw\n')
    expect((await POST(req({ usernames: 'a' }))).status).toBe(200)
    expect(calls()).toEqual(['https://maigret.test/', 'https://maigret.test/api/scan'])
    expect(h.fetch.mock.calls[0]![1].headers.get('authorization')).toBe(`Basic ${btoa('brandfox:pw')}`)
  })
  it('says when the password or the address is wrong', async () => {
    for (const [status, text] of [[401, 'password'], [404, 'MAIGRET_URL'], [200, 'MAIGRET_URL']] as const) {
      h.fetch.mockResolvedValueOnce(new Response('x', { status }))
      const res = await POST(req({ usernames: 'a' }))
      expect(res.status).toBe(503)
      expect((await res.json()).error).toContain(text)
    }
  })
  it('reports an unreachable service', async () => {
    h.fetch.mockRejectedValue(new Error('ECONNREFUSED'))
    expect((await POST(req({ usernames: 'a' }))).status).toBe(503)
  })
  it('says so when maigret is at its limit', async () => {
    const reply = h.fetch.getMockImplementation()!
    h.fetch.mockImplementation(async (url: string) => (url.endsWith('/api/scan') ? new Response('{}', { status: 429 }) : reply(url)))
    expect((await POST(req({ usernames: 'a' }))).status).toBe(429)
  })
})

describe('events', () => {
  it('returns news from the given position to the owner only', async () => {
    const job = signJob('u1', JOB)
    const res = await events(req({ job, after: 3 }))
    expect(await res.json()).toMatchObject({ next: 4, events: [{ type: 'done' }] })
    expect(calls()).toEqual([`http://maigret.test/api/scan/${JOB}/events?after=3`])
    expect((await events(req({ job: signJob('u2', JOB), after: 0 }))).status).toBe(404)
    for (const after of [-1, 1.5, '0', undefined]) expect((await events(req({ job, after }))).status).toBe(400)
  })
  it('tells a lost search (404) from an unreachable service (503)', async () => {
    h.fetch.mockResolvedValueOnce(new Response('{}', { status: 404 }))
    expect((await events(req({ job: signJob('u1', JOB), after: 0 }))).status).toBe(404)
    h.fetch.mockRejectedValueOnce(new Error('down'))
    expect((await events(req({ job: signJob('u1', JOB), after: 0 }))).status).toBe(503)
  })
})

describe('jobs and reports', () => {
  it('only the user who started a scan can use its id', async () => {
    const job = signJob('u1', JOB)
    expect(openJob('u1', job)).toBe(JOB)
    expect(openJob('u2', job)).toBeNull()
    expect(openJob('u1', JOB)).toBeNull()
    expect((await stop(req({ job: signJob('u2', JOB) }))).status).toBe(404)
    expect((await stop(req({ job }))).status).toBe(200)
  })
  it('serves reports as downloads and refuses other paths', async () => {
    const job = signJob('u1', JOB)
    const ok = await report(req({ job, file: 'report_a b.html' }))
    expect(ok.status).toBe(200)
    expect(ok.headers.get('content-disposition')).toMatch(/^attachment/)
    expect(ok.headers.get('content-type')).toBe('application/octet-stream')
    expect(calls().at(-1)).toBe(`http://maigret.test/reports/search_${JOB}/report_a%20b.html`)
    for (const file of ['../x.csv', 'report_../../x.csv', 'report_a\\b.csv', 'settings.json', 1]) {
      expect((await report(req({ job, file }))).status).toBe(404)
    }
    expect((await report(req({ job: signJob('u2', JOB), file: 'combined_graph.html' }))).status).toBe(404)
  })
})
