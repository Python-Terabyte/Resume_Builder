/**
 * Finds public profiles by a person's name, using only the sites' own public search APIs.
 * For other sites (Instagram, Facebook, ...) the page links to their own search instead.
 */
import { hasWords, statedPronouns } from '@/lib/people-filter'

/** location, work and gender are what the person states on the profile, else ''. */
export interface Person {
  name: string; handle: string; bio: string; avatar: string | null; url: string
  location: string; work: string; gender: string
}
/** Passed to the sites' own search where that finds more. Filtering itself happens in people-filter.ts. */
export interface Hints { location: string; work: string }
export interface PeopleGroup { site: string; people: Person[]; failed?: boolean }

async function getJson<T>(url: string, headers: Record<string, string> = {}): Promise<T> {
  const res = await fetch(url, {
    headers: { Accept: 'application/json', 'User-Agent': 'people-search', ...headers },
    cache: 'no-store',
    signal: AbortSignal.timeout(8_000),
  })
  if (!res.ok) throw new Error(`HTTP ${res.status}`)
  return res.json() as Promise<T>
}

const ENTITIES: Record<string, string> = { amp: '&', lt: '<', gt: '>', quot: '"', '#39': "'", nbsp: ' ' }

/** Mastodon bios are HTML. The result is shown as plain text, never as markup. */
export function htmlToText(html: string): string {
  return html
    .replace(/<br\s*\/?>|<\/p>\s*<p>/gi, '\n')
    .replace(/<[^>]*>/g, '')
    .replace(/&(amp|lt|gt|quot|#39|nbsp);/g, (_, e: string) => ENTITIES[e]!)
    .trim()
}

/** Addresses come from other sites: only https ones are passed on. */
const https = (url: unknown) => (typeof url === 'string' && url.startsWith('https://') ? url : null)

async function bluesky(name: string, hints: Hints): Promise<Person[]> {
  interface Actor { handle: string; displayName?: string; description?: string; avatar?: string; pronouns?: string; labels?: { val: string }[] }
  const find = async (q: string) => (await getJson<{ actors: Actor[] }>(
    `https://api.bsky.app/xrpc/app.bsky.actor.searchActors?limit=100&q=${encodeURIComponent(q)}`)).actors
  const extra = [hints.location, hints.work].filter(Boolean)
  // Bluesky also searches bios, so "name + place" finds people beyond the first 100 with that name.
  const [actors, ...more] = await Promise.all([find(name), ...extra.map((w) => find(`${name} ${w}`).catch(() => []))])
  const isNamed = (a: Actor) => name.split(' ').every((w) => hasWords(`${a.displayName ?? ''} ${a.handle}`, w))
  const unique = new Map([...actors!, ...more.flat().filter(isNamed)].map((a) => [a.handle, a]))
  return [...unique.values()]
    // These people asked not to be shown outside Bluesky.
    .filter((a) => !a.labels?.some((l) => l.val === '!no-unauthenticated'))
    .map((a) => ({
      name: a.displayName || a.handle, handle: `@${a.handle}`, bio: a.description ?? '', avatar: https(a.avatar),
      location: '', work: '', gender: a.pronouns || statedPronouns(a.description ?? ''),
      url: `https://bsky.app/profile/${encodeURIComponent(a.handle)}`,
    }))
}

async function mastodon(name: string): Promise<Person[]> {
  interface Account { acct: string; username: string; display_name: string; note: string; avatar: string; url: string; discoverable: boolean | null; fields?: { name: string; value: string }[] }
  const { accounts } = await getJson<{ accounts: Account[] }>(
    `https://mastodon.social/api/v2/search?type=accounts&limit=40&q=${encodeURIComponent(name)}`)
  return accounts
    // These people opted out of being suggested to others.
    .filter((a) => a.discoverable !== false && https(a.url))
    .map((a) => {
      const bio = htmlToText(a.note)
      // People name these profile fields themselves.
      const field = (label: RegExp) => htmlToText(a.fields?.find((f) => label.test(f.name.trim()))?.value ?? '')
      return {
        name: a.display_name || a.username, handle: `@${a.acct}`, bio, avatar: https(a.avatar), url: a.url,
        location: field(/^(location|city|country|based in|lives in)$/i), work: field(/^(work|job|occupation|profession|company)$/i),
        gender: field(/^(pronouns?|gender)$/i) || statedPronouns(bio),
      }
    })
}

async function github(name: string, hints: Hints): Promise<Person[]> {
  interface Hit { login: string; avatar_url: string }
  const token = process.env.GITHUB_TOKEN?.trim()
  const headers: Record<string, string> = token ? { Authorization: `Bearer ${token}` } : {}
  const quoted = (s: string) => `"${s.replace(/["\\]/g, ' ')}"`
  const place = hints.location ? ` location:${quoted(hints.location)}` : ''
  const q = encodeURIComponent(`${quoted(name)} in:name,login type:user${place}`)
  // Each bio is one more request, hence the shorter list.
  const { items } = await getJson<{ items: Hit[] }>(`https://api.github.com/search/users?per_page=10&q=${q}`, headers)
  return Promise.all(items.map(async (u) => {
    // Without a token GitHub allows 60 of these an hour; past that, people are listed without a bio.
    const more = await getJson<{ name?: string | null; bio?: string | null; location?: string | null; company?: string | null }>(
      `https://api.github.com/users/${encodeURIComponent(u.login)}`, headers).catch(() => null)
    return {
      name: more?.name || u.login, handle: `@${u.login}`, bio: more?.bio ?? '', avatar: https(u.avatar_url),
      // GitHub only returned people in the asked place, also when the details could not be loaded.
      location: more ? more.location ?? '' : hints.location, work: more?.company ?? '', gender: statedPronouns(more?.bio ?? ''),
      url: `https://github.com/${encodeURIComponent(u.login)}`,
    }
  }))
}

const SITES: [string, (name: string, hints: Hints) => Promise<Person[]>][] = [['Bluesky', bluesky], ['Mastodon', mastodon], ['GitHub', github]]

/** One group per site. A site that fails does not spoil the others. */
export function searchPeople(name: string, hints: Hints): Promise<PeopleGroup[]> {
  return Promise.all(SITES.map(async ([site, search]) => {
    try {
      return { site, people: await search(name, hints) }
    } catch (err) {
      console.error(`[people-search] ${site}:`, (err as Error).message)
      return { site, people: [], failed: true }
    }
  }))
}
