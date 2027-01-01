'use client'

import { useState } from 'react'
import { C } from '@/components/HomeShell'
import { applyFilters, NO_FILTERS, type Gender, type PeopleFilters } from '@/lib/people-filter'
import type { PeopleGroup, Person } from '@/lib/people-search'

const card = { background: C.matteCard, border: `1px solid ${C.chocBorder}` }

/** Sites without a free, open people search for other apps (YouTube has one, but needs an API key). */
const OWN_SEARCH: [string, (q: string) => string][] = [
  ['Instagram', q => `https://www.instagram.com/explore/search/keyword/?q=${q}`],
  ['Facebook', q => `https://www.facebook.com/search/people/?q=${q}`],
  ['LinkedIn', q => `https://www.linkedin.com/search/results/people/?keywords=${q}`],
  ['TikTok', q => `https://www.tiktok.com/search/user?q=${q}`],
  ['X', q => `https://x.com/search?f=user&q=${q}`],
  ['YouTube', q => `https://www.youtube.com/results?search_query=${q}`],
]

const TEXT_FILTERS: ['location' | 'work' | 'include' | 'exclude', string, string][] = [
  ['location', 'Location', 'e.g. Lahore'],
  ['work', 'Work or interest', 'e.g. designer'],
  ['include', 'Must include', 'words, separated by commas'],
  ['exclude', 'Must not include', 'e.g. bot, fan'],
]
const field = 'block w-full rounded-lg border border-white/15 bg-[#120B07] px-3 py-2 text-sm text-white outline-none focus:ring-2 focus:ring-[#C9A84C]'

/** A profile picture straight from its site. Falls back to a letter when there is none or it fails. */
export function Avatar({ src, name }: { src: unknown; name: string }) {
  const [failed, setFailed] = useState(false)
  if (typeof src === 'string' && src.startsWith('https://') && !failed) {
    // eslint-disable-next-line @next/next/no-img-element -- any host; the optimizer would need a fixed list
    return <img src={src} alt="" loading="lazy" referrerPolicy="no-referrer" onError={() => setFailed(true)} className="h-11 w-11 shrink-0 rounded-full object-cover" />
  }
  return (
    <div aria-hidden className="flex h-11 w-11 shrink-0 items-center justify-center rounded-full text-sm font-bold" style={{ background: C.chocMid, color: C.goldLight }}>
      {([...name.replace(/^@/, '')][0] ?? '?').toUpperCase()}
    </div>
  )
}

function People({ people }: { people: (Person & { reasons: string[] })[] }) {
  return (
    <ul className="grid gap-3 sm:grid-cols-2">
      {people.map(p => (
        <li key={p.url} className="min-w-0">
          <a href={p.url} target="_blank" rel="noopener noreferrer" className="flex h-full gap-3 rounded-xl border border-white/10 p-3 transition hover:bg-white/5">
            <Avatar src={p.avatar} name={p.name} />
            <span className="min-w-0">
              <span className="block truncate text-sm font-bold text-white">{p.name}</span>
              <span className="block truncate text-xs" style={{ color: C.oceanLight }}>{p.handle}</span>
              {(p.location || p.work || p.gender) && <span className="mt-1 block break-words text-xs" style={{ color: C.goldLight }}>{[p.location, p.work, p.gender].filter(Boolean).join(' · ')}</span>}
              {p.bio && <span className="mt-1 line-clamp-3 break-words text-xs" title={p.bio}>{p.bio}</span>}
              {p.reasons.length > 0 && <span className="mt-2 block break-words text-xs" style={{ color: C.oceanLight }}>✓ {p.reasons.join(' · ')}</span>}
            </span>
          </a>
        </li>
      ))}
    </ul>
  )
}

export default function PeopleSearch() {
  const [query, setQuery] = useState('')
  const [filters, setFilters] = useState<PeopleFilters>(NO_FILTERS)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [result, setResult] = useState<{ name: string; groups: PeopleGroup[] } | null>(null)

  async function search(e: React.FormEvent) {
    e.preventDefault()
    const name = query.trim()
    if (busy || !name) return
    setBusy(true); setError(null); setResult(null)
    try {
      const res = await fetch('/api/username-search/people', {
        method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ name, location: filters.location, work: filters.work }),
      })
      const data = await res.json().catch(() => null)
      if (!res.ok || !data) throw new Error(data?.error ?? 'The search failed. Please try again.')
      setResult({ name, groups: data.groups })
    } catch (err) {
      setError((err as Error).message)
    } finally {
      setBusy(false)
    }
  }

  const set = (change: Partial<PeopleFilters>) => setFilters(f => ({ ...f, ...change }))
  const filtering = JSON.stringify(filters) !== JSON.stringify(NO_FILTERS)

  return (
    <>
      <form onSubmit={search} className="rounded-2xl p-5 sm:p-6" style={{ ...card, borderTop: `3px solid ${C.gold}` }}>
        <label htmlFor="person" className="mb-2 block text-sm font-semibold text-white">Name</label>
        <div className="flex flex-col gap-3 sm:flex-row">
          <input
            id="person" value={query} onChange={e => setQuery(e.target.value)} maxLength={100} placeholder="First name, or first and last name" autoComplete="off" spellCheck={false}
            className="min-w-0 flex-1 rounded-lg border border-white/15 bg-[#120B07] px-3 py-2.5 text-sm text-white outline-none placeholder:text-white/40 focus:ring-2 focus:ring-[#C9A84C]"
          />
          <button type="submit" disabled={busy || !query.trim()} className="rounded-lg px-6 py-2.5 text-sm font-semibold text-white transition hover:brightness-110 disabled:opacity-50"
            style={{ background: `linear-gradient(135deg, ${C.chocMid} 0%, ${C.gold} 100%)` }}>
            {busy ? 'Searching…' : 'Search'}
          </button>
        </div>

        <fieldset className="mt-5 border-t border-white/10 pt-4">
          <legend className="sr-only">Filters</legend>
          <div className="mb-3 flex items-center justify-between text-sm">
            <span className="font-semibold text-white">Filters (optional)</span>
            {filtering && <button type="button" onClick={() => setFilters(NO_FILTERS)} className="text-xs font-semibold hover:underline" style={{ color: C.goldLight }}>Clear filters</button>}
          </div>
          <div className="grid gap-3 sm:grid-cols-2">
            {TEXT_FILTERS.map(([key, label, hint]) => (
              <label key={key} className="block text-xs">
                {label}
                <input value={filters[key]} onChange={e => set({ [key]: e.target.value })} maxLength={100} placeholder={hint} autoComplete="off" className={`mt-1 placeholder:text-white/40 ${field}`} />
              </label>
            ))}
            <label className="block text-xs">
              Gender or pronouns, if stated
              <select value={filters.gender} onChange={e => set({ gender: e.target.value as Gender | '' })} className={`mt-1 ${field}`}>
                <option value="">Any</option>
                <option value="she">She / woman</option>
                <option value="he">He / man</option>
                <option value="they">They / non-binary</option>
              </select>
            </label>
            <div className="flex flex-wrap items-end gap-x-5 gap-y-2 pb-2 text-sm">
              <label className="flex cursor-pointer items-center gap-2"><input type="checkbox" checked={filters.photoOnly} onChange={e => set({ photoOnly: e.target.checked })} className="accent-[#C9A84C]" />With photo</label>
              <label className="flex cursor-pointer items-center gap-2"><input type="checkbox" checked={filters.bioOnly} onChange={e => set({ bioOnly: e.target.checked })} className="accent-[#C9A84C]" />With bio</label>
            </div>
          </div>
          <p className="mt-3 text-xs">Filters use only what people wrote on their profile. Press Search again after changing the location or work, to find more people.</p>
        </fieldset>
      </form>

      {error && <div role="alert" className="mt-5 rounded-xl border border-red-400/30 bg-red-500/10 px-4 py-3 text-sm text-red-200">{error}</div>}

      {result && (
        <>
          {result.groups.map(g => {
            const sorted = g.people.map(p => ({ ...p, ...applyFilters(p, filters) }))
            const match = sorted.filter(p => p.group === 'match')
            const other = sorted.filter(p => p.group === 'other')
            return (
            <section key={g.site} className="mt-5 rounded-2xl p-5" style={card} aria-label={g.site}>
              <h2 className="mb-3 flex items-baseline justify-between gap-3 text-base font-bold text-white">
                {g.site}
                {!g.failed && <span className="text-xs font-normal" style={{ color: C.text }}>{match.length} {filtering ? 'matching' : 'shown'}</span>}
              </h2>
              {g.failed ? <p className="text-sm">{g.site} did not answer. Try again in a few minutes.</p>
                : match.length + other.length === 0 ? <p className="text-sm">{g.people.length ? 'Your filters leave no one here.' : 'No one found with this name.'}</p> : (
                  <div className="max-h-[30rem] overflow-y-auto">
                    {match.length > 0 ? <People people={match} /> : <p className="text-sm">No profile states everything you asked for.</p>}
                    {other.length > 0 && (
                      <details className="mt-4">
                        <summary className="cursor-pointer text-sm font-semibold" style={{ color: C.goldLight }}>Other results ({other.length})</summary>
                        <p className="mb-3 mt-1 text-xs">Same name, but the profile does not state everything you asked for. It could still be the right person.</p>
                        <People people={other} />
                      </details>
                    )}
                  </div>
                )}
            </section>
            )
          })}

          <section className="mt-5 rounded-2xl p-5" style={card} aria-labelledby="own-search">
            <h2 id="own-search" className="text-base font-bold text-white">Search on other sites</h2>
            <p className="mb-3 mt-1 text-sm">BrandFox cannot list people from these sites. Each button opens the site&apos;s own search for “{result.name}”. You may need to sign in there.</p>
            <div className="flex flex-wrap gap-2">
              {OWN_SEARCH.map(([site, url]) => (
                <a key={site} href={url(encodeURIComponent(result.name))} target="_blank" rel="noopener noreferrer"
                  className="rounded-lg border px-3 py-1.5 text-xs font-semibold transition hover:bg-white/5" style={{ borderColor: C.goldBorder, color: C.goldLight }}>
                  {site} ↗
                </a>
              ))}
            </div>
          </section>
          <p className="mt-4 text-xs">Many people share the same name. Check each account before relying on it.</p>
        </>
      )}
    </>
  )
}
