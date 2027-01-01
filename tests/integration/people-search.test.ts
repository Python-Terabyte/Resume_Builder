import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { NextRequest } from 'next/server'

const h = vi.hoisted(() => ({ user: null as { uid: string } | null }))
vi.mock('@/lib/username-search', () => ({ getSearchUser: async () => h.user }))
vi.mock('@/lib/security/guard', async () => {
  const { NextResponse } = await import('next/server')
  return {
    jsonError: (status: number, error: string) => NextResponse.json({ error }, { status }),
    readJsonBody: async (r: Request) => ({ ok: true, data: await r.json() }),
    enforceRateLimits: async () => null,
  }
})

import { htmlToText, type PeopleGroup } from '@/lib/people-search'
import { POST } from '@/app/api/username-search/people/route'

const fetchMock = vi.fn()
const search = (name: unknown, more = {}) => POST(new NextRequest('http://localhost/x', { method: 'POST', body: JSON.stringify({ name, ...more }) }))
const groups = async (name: string) => ((await (await search(name)).json()) as { groups: PeopleGroup[] }).groups

beforeEach(() => {
  h.user = { uid: 'u1' }
  vi.stubGlobal('fetch', fetchMock)
  vi.spyOn(console, 'error').mockImplementation(() => {})
  fetchMock.mockReset().mockImplementation(async (url: string) => {
    if (url.includes('bsky')) return Response.json({ actors: [
      { handle: 'a.test', displayName: 'Ann', description: 'Hi', pronouns: 'she/her', avatar: 'https://x/a.png' },
      { handle: 'hidden.test', labels: [{ val: '!no-unauthenticated' }] },
    ] })
    if (url.includes('mastodon')) return Response.json({ accounts: [
      { acct: 'ann@b.test', username: 'ann', display_name: '', note: '<p>One &amp; two</p><p>&lt;b&gt;</p>', avatar: 'javascript:1', url: 'https://b.test/@ann', discoverable: true, fields: [{ name: 'Location', value: '<b>Oslo</b>' }] },
      { acct: 'no', username: 'no', display_name: 'No', note: '', avatar: '', url: 'https://b.test/@no', discoverable: false },
      { acct: 'bad', username: 'bad', display_name: 'Bad', note: '', avatar: '', url: 'javascript:alert(1)', discoverable: true },
    ] })
    if (url.includes('/search/users')) return Response.json({ items: [{ login: 'ann1', avatar_url: 'https://x/g.png' }] })
    return new Response('{}', { status: 403 }) // GitHub profile limit reached
  })
})
afterEach(() => vi.unstubAllGlobals())

it('lists people per site with picture and bio, without opted-out people and unsafe addresses', async () => {
  const [bluesky, mastodon, github] = await groups('  Ann   Lee ')
  expect(bluesky!.people).toEqual([{ name: 'Ann', handle: '@a.test', bio: 'Hi', avatar: 'https://x/a.png', url: 'https://bsky.app/profile/a.test', location: '', work: '', gender: 'she/her' }])
  expect(mastodon!.people).toEqual([{ name: 'ann', handle: '@ann@b.test', bio: 'One & two\n<b>', avatar: null, url: 'https://b.test/@ann', location: 'Oslo', work: '', gender: '' }])
  expect(github!.people).toEqual([{ name: 'ann1', handle: '@ann1', bio: '', avatar: 'https://x/g.png', url: 'https://github.com/ann1', location: '', work: '', gender: '' }])
  expect(String(fetchMock.mock.calls[0]![0])).toContain('q=Ann%20Lee')
})

it('passes location and work on to the sites that can use them', async () => {
  await search('Ann', { location: 'New York', work: 'chef' })
  const urls = fetchMock.mock.calls.map((c) => decodeURIComponent(String(c[0])))
  expect(urls.filter((u) => u.includes('bsky')).map((u) => u.split('q=')[1])).toEqual(['Ann', 'Ann New York', 'Ann chef'])
  expect(urls.find((u) => u.includes('/search/users'))).toContain('type:user location:"New York"')
  expect((await search('Ann', { location: 'x'.repeat(101) })).status).toBe(400)
})

it('one failing site does not spoil the others', async () => {
  const reply = fetchMock.getMockImplementation()!
  fetchMock.mockImplementation(async (url: string) => { if (url.includes('mastodon')) throw new Error('down'); return reply(url) })
  const [bluesky, mastodon] = await groups('Ann')
  expect(bluesky!.people).toHaveLength(1)
  expect(mastodon).toEqual({ site: 'Mastodon', people: [], failed: true })
})

it('needs search access and a sensible name', async () => {
  for (const name of ['', 'a', 'x'.repeat(101), 5]) expect((await search(name)).status).toBe(400)
  h.user = null
  expect((await search('Ann')).status).toBe(403)
  expect(fetchMock).not.toHaveBeenCalled()
})

it('turns an HTML bio into text once, without decoding twice', () => {
  expect(htmlToText('a<br>b &amp;lt;c&amp;gt;')).toBe('a\nb &lt;c&gt;')
})
