'use client'

import Image from 'next/image'
import Link from 'next/link'
import { useEffect, useRef, useState } from 'react'
import { useRouter } from 'next/navigation'
import { SessionProvider } from 'next-auth/react'
import { AuthProvider, useAuth } from '@/lib/AuthContext'
import { C } from '@/components/HomeShell'
import SitePicker, { usePickedSites } from '@/components/SitePicker'
import PeopleSearch, { Avatar } from '@/components/PeopleSearch'

interface Found { username: string; site: string; url: string; ids: Record<string, string | number> }
interface ReportFiles { username: string; files: string[] }
type ScanEvent =
  | { type: 'start'; username: string; total: number }
  | ({ type: 'found' } & Found)
  | { type: 'error'; message: string }
  | { type: 'stopped' }
  | { type: 'reporting' }
  | { type: 'done'; error?: string; reports?: ReportFiles[]; graph?: string }

const gold = { background: `linear-gradient(135deg, ${C.chocMid} 0%, ${C.gold} 100%)` }
const card = { background: C.matteCard, border: `1px solid ${C.chocBorder}` }
const HIDDEN_DETAILS = /image|photo|avatar|url|^uid$|_id$|^bio$/i

/** Facts about the person come before things like follower counts. */
const MAIN_DETAILS = /^(fullname|name|gender|sex|pronouns|age|birth.*|location|city|country|occupation|job.*|company)$/i

/** The latest search of this browser, so it can be picked up again after leaving the page. */
const JOB_KEY = 'usernameSearchJob'

const postJson = (path: string, body: unknown, signal?: AbortSignal) =>
  fetch(`/api/username-search${path}`, {
    method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body), signal,
  })

/** Result links come from scanned sites: only real web addresses may be clickable. */
const isWebUrl = (u: string) => /^https?:\/\//i.test(u)

function SearchPage() {
  const [mode, setMode] = useState<'username' | 'name'>('username')
  const [query, setQuery] = useState('')
  const [scope, setScope] = useState<'popular' | 'all' | 'pick'>('popular')
  const [picked, setPicked] = usePickedSites()
  const [running, setRunning] = useState(false)
  const [reporting, setReporting] = useState(false)
  const [reconnecting, setReconnecting] = useState(false)
  const [stopping, setStopping] = useState(false)
  const [finished, setFinished] = useState<'done' | 'stopped' | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [progress, setProgress] = useState({ username: '', checked: 0, total: 0 })
  const [found, setFound] = useState<Found[]>([])
  const [reports, setReports] = useState<{ list: ReportFiles[]; graph?: string }>({ list: [] })
  const [job, setJob] = useState<string | null>(null)
  const abort = useRef<AbortController | null>(null)

  useEffect(() => {
    const saved = localStorage.getItem(JOB_KEY)
    if (saved) void follow(saved)
    return () => abort.current?.abort()
    // eslint-disable-next-line react-hooks/exhaustive-deps -- once, when the page opens
  }, [])

  function reset() {
    abort.current?.abort()
    abort.current = new AbortController()
    setRunning(true); setStopping(false); setReporting(false); setReconnecting(false); setFinished(null); setError(null); setJob(null)
    setFound([]); setReports({ list: [] }); setProgress({ username: '', checked: 0, total: 0 })
    return abort.current.signal
  }

  async function search(e: React.FormEvent) {
    e.preventDefault()
    if (!canSearch) return
    const signal = reset()
    try {
      const res = await postJson('', { usernames: query, allSites: scope === 'all', ...(scope === 'pick' ? { sites: picked } : {}) }, signal)
      const data = await res.json().catch(() => null)
      if (!res.ok || !data?.job) throw new Error(data?.error ?? 'The search could not be started.')
      localStorage.setItem(JOB_KEY, data.job)
      await follow(data.job)
    } catch (err) {
      if (signal.aborted) return
      setError((err as Error).message)
      setRunning(false)
    }
  }

  /** Asks for news until the search is done. The search itself runs on the server. */
  async function follow(id: string) {
    const signal = reset()
    setJob(id)
    const started = Date.now()
    let after = 0
    let stopped = false
    while (!signal.aborted) {
      let wait = Date.now() - started < 60_000 ? 2000 : 5000
      const res = await postJson('/events', { job: id, after }, signal).catch(() => null)
      const data = res?.ok ? await res.json().catch(() => null) : null
      if (signal.aborted) return
      if (res && [400, 401, 403, 404].includes(res.status)) {
        localStorage.removeItem(JOB_KEY)
        setError(res.status === 404 ? 'This search is no longer available. The search service may have restarted.' : 'You no longer have access to this search.')
        setReconnecting(false)
        setRunning(false)
        return
      }
      setReconnecting(!data)
      if (data) {
        after = data.next
        const events = data.events as ScanEvent[]
        const start = events.findLast(ev => ev.type === 'start')
        setProgress(p => ({ username: start?.username ?? p.username, ...data.progress }))
        const hits = events.filter(ev => ev.type === 'found')
        if (hits.length) setFound(f => [...f, ...hits])
        for (const ev of events) {
          if (ev.type === 'stopped') stopped = true
          else if (ev.type === 'reporting') setReporting(true)
          else if (ev.type === 'error') setError(ev.message)
          else if (ev.type === 'done') {
            if (ev.error) setError(`The reports could not be created: ${ev.error}`)
            setReports({ list: ev.reports ?? [], graph: ev.graph })
            setFinished(stopped ? 'stopped' : 'done')
            setRunning(false)
            return
          }
        }
        if (data.more) wait = 0
      }
      await new Promise(r => setTimeout(r, wait))
    }
  }

  async function stop() {
    if (!job) return
    setStopping(true)
    const res = await postJson('/stop', { job }).catch(() => null)
    if (!res?.ok) { setStopping(false); setError('The search could not be stopped.') }
  }

  async function download(file: string) {
    const res = await postJson('/report', { job, file }).catch(() => null)
    if (!res?.ok) { setError('The report could not be downloaded.'); return }
    const url = URL.createObjectURL(await res.blob())
    const a = document.createElement('a')
    a.href = url
    a.download = file
    a.click()
    setTimeout(() => URL.revokeObjectURL(url), 10_000)
  }

  const canSearch = !running && query.trim() !== '' && (scope !== 'pick' || picked.length > 0)

  // Sites that do not allow this kind of username are skipped, so a finished search can check fewer than planned.
  const percent = finished === 'done' ? 100 : progress.total ? Math.min(100, Math.round((progress.checked / progress.total) * 100)) : 0

  return (
    <div className="relative flex min-h-screen flex-col font-sans" style={{ background: '#120B07', color: C.text }}>
      <div className="pointer-events-none fixed inset-0 overflow-hidden" aria-hidden>
        <div className="anim-orb absolute rounded-full" style={{ width: 600, height: 600, top: -180, right: -160, background: 'radial-gradient(circle, rgba(201,168,76,.13) 0%, transparent 70%)', filter: 'blur(40px)' }} />
        <div className="anim-orb-slow absolute rounded-full" style={{ width: 500, height: 500, bottom: -140, left: -140, background: 'radial-gradient(circle, rgba(13,144,128,.11) 0%, transparent 70%)', filter: 'blur(40px)' }} />
      </div>

      <header className="relative z-10 flex items-center justify-between px-4 py-3 sm:px-8 sm:py-4"
        style={{ borderBottom: `1px solid ${C.goldBorder}`, background: 'rgba(7,8,9,.7)', backdropFilter: 'blur(12px)' }}
      >
        <Link href="/workspace"><Image src="/logo.png" alt="BrandFox" width={130} height={36} className="h-7 w-auto object-contain sm:h-8" /></Link>
        <Link href="/workspace" className="text-sm font-medium transition hover:brightness-125" style={{ color: C.gold }}>← Workspace</Link>
      </header>

      <main className="relative z-10 mx-auto w-full max-w-4xl flex-1 px-4 py-10 sm:px-6 sm:py-14">
        <div className="mb-8 text-center">
          <div className="mb-2 text-xs font-semibold uppercase tracking-widest" style={{ color: C.oceanLight }}>Username Search</div>
          <h1 className="text-2xl font-bold text-white sm:text-3xl">Find accounts by {mode}</h1>
          <p className="mt-2 text-sm" style={{ color: C.text }}>Checks public profile pages. Use it only for lawful purposes.</p>
        </div>

        <div className="mb-5 flex justify-center gap-2">
          {(['username', 'name'] as const).map(m => (
            <button key={m} type="button" aria-pressed={mode === m} onClick={() => setMode(m)}
              className="rounded-full border px-5 py-2 text-sm font-semibold transition hover:brightness-125"
              style={mode === m ? { ...gold, borderColor: C.gold, color: '#fff' } : { borderColor: C.goldBorder, color: C.goldLight }}>
              By {m}
            </button>
          ))}
        </div>

        {/* Both stay mounted, so switching keeps the results and a running search. */}
        <div hidden={mode !== 'name'}><PeopleSearch /></div>
        <div hidden={mode !== 'username'}>
        <form onSubmit={search} className="rounded-2xl p-5 sm:p-6" style={{ ...card, borderTop: `3px solid ${C.gold}` }}>
          <label htmlFor="usernames" className="mb-2 block text-sm font-semibold text-white">Username</label>
          <div className="flex flex-col gap-3 sm:flex-row">
            <input
              id="usernames" value={query} onChange={e => setQuery(e.target.value)} disabled={running}
              placeholder="Up to 5, separated by spaces" autoComplete="off" autoCapitalize="none" spellCheck={false}
              className="min-w-0 flex-1 rounded-lg border border-white/15 bg-[#120B07] px-3 py-2.5 text-sm text-white outline-none placeholder:text-white/40 focus:ring-2 focus:ring-[#C9A84C] disabled:opacity-60"
            />
            {running ? (
              <button type="button" onClick={stop} disabled={!job || stopping}
                className="rounded-lg border px-6 py-2.5 text-sm font-semibold transition hover:bg-white/5 disabled:opacity-60"
                style={{ borderColor: C.goldBorder, color: C.goldLight }}
              >
                {stopping ? 'Stopping…' : 'Stop'}
              </button>
            ) : (
              <button type="submit" disabled={!canSearch} className="rounded-lg px-6 py-2.5 text-sm font-semibold text-white transition hover:brightness-110 disabled:opacity-50" style={gold}>
                Search
              </button>
            )}
          </div>
          <fieldset disabled={running} className="mt-4 flex flex-col gap-2 text-sm sm:flex-row sm:gap-6">
            <legend className="sr-only">Sites to check</legend>
            <label className="flex cursor-pointer items-center gap-2">
              <input type="radio" name="scope" checked={scope === 'popular'} onChange={() => setScope('popular')} className="accent-[#C9A84C]" />
              Popular sites (faster)
            </label>
            <label className="flex cursor-pointer items-center gap-2">
              <input type="radio" name="scope" checked={scope === 'all'} onChange={() => setScope('all')} className="accent-[#C9A84C]" />
              All sites, 30,000+ (about 15–20 minutes)
            </label>
            <label className="flex cursor-pointer items-center gap-2">
              <input type="radio" name="scope" checked={scope === 'pick'} onChange={() => setScope('pick')} className="accent-[#C9A84C]" />
              Choose sites{picked.length > 0 && ` (${picked.length})`}
            </label>
          </fieldset>
          {scope === 'pick' && <SitePicker picked={picked} onChange={setPicked} disabled={running} />}
        </form>

        {error && (
          <div role="alert" className="mt-5 rounded-xl border border-red-400/30 bg-red-500/10 px-4 py-3 text-sm text-red-200">{error}</div>
        )}

        {(running || finished) && (
          <section className="mt-5 rounded-2xl p-5" style={card} aria-label="Progress">
            <div className="mb-2 flex items-center justify-between gap-4 text-sm">
              <span className="truncate" role="status">
                {finished === 'done' ? 'Search finished' : finished === 'stopped' ? 'Search stopped'
                  : reconnecting ? 'Connection lost. Trying again…'
                  : reporting ? 'Creating reports…'
                  : progress.total === 0 ? 'Starting…' : `Searching for ${progress.username}`}
              </span>
              <span className="shrink-0 tabular-nums">
                {finished ? `${progress.checked.toLocaleString()} sites checked` : `${progress.checked.toLocaleString()} / ${progress.total.toLocaleString()} sites`}
              </span>
            </div>
            <div className="h-2 overflow-hidden rounded-full" style={{ background: 'rgba(201,168,76,.12)' }}
              role="progressbar" aria-label="Sites checked" aria-valuenow={percent} aria-valuemin={0} aria-valuemax={100}>
              <div className="h-full rounded-full transition-[width]" style={{ width: `${percent}%`, background: C.gold }} />
            </div>
          </section>
        )}

        {running && <p className="mt-3 text-center text-xs">You can close this page. The search keeps running, and the results will be here when you come back.</p>}

        {(reports.list.length > 0 || reports.graph) && (
          <section className="mt-5 rounded-2xl p-5" style={card} aria-labelledby="reports-title">
            <h2 id="reports-title" className="mb-3 text-base font-bold text-white">Download reports</h2>
            <div className="space-y-3">
              {reports.list.map(r => (
                <div key={r.files[0]} className="flex flex-wrap items-center gap-2">
                  <span className="mr-2 min-w-0 truncate text-sm">{r.username}</span>
                  {r.files.map(f => <FileButton key={f} label={f.split('.').pop()!.toUpperCase()} onClick={() => download(f)} />)}
                </div>
              ))}
              {reports.graph && <FileButton label="Connections graph (HTML)" onClick={() => download(reports.graph!)} />}
            </div>
          </section>
        )}

        {(running || finished) && (
          <section className="mt-5" aria-labelledby="results-title">
            <h2 id="results-title" className="mb-3 text-base font-bold text-white">
              {found.length} {found.length === 1 ? 'account' : 'accounts'} found
            </h2>
            {found.length === 0 && finished && (
              <p className="text-sm">
                {finished === 'stopped' ? 'Stopped before any account was found.' : `No accounts found. Check the spelling${scope === 'all' ? '' : ', or search more sites'}.`}
              </p>
            )}
            <ul className="grid gap-3 sm:grid-cols-2">
              {found.map((f, i) => {
                const details = Object.entries(f.ids ?? {}).filter(([k, v]) => v !== '' && !HIDDEN_DETAILS.test(k))
                  .sort(([a], [b]) => Number(MAIN_DETAILS.test(b)) - Number(MAIN_DETAILS.test(a))).slice(0, 8)
                return (
                  <li key={`${f.site}-${f.username}-${i}`} className="min-w-0 rounded-xl p-4" style={{ ...card, borderLeft: `3px solid ${C.oceanLight}` }}>
                    <div className="flex gap-3">
                    {f.ids?.image && <Avatar src={f.ids.image} name={f.username} />}
                    <div className="min-w-0">
                    <div className="truncate text-sm font-bold text-white">{f.site}</div>
                    {isWebUrl(f.url) ? (
                      <a href={f.url} target="_blank" rel="noopener noreferrer" className="block truncate text-xs underline-offset-2 hover:underline" style={{ color: C.oceanLight }}>{f.url}</a>
                    ) : <div className="truncate text-xs">{f.url}</div>}
                    </div>
                    </div>
                    {f.ids?.bio && <p className="mt-2 line-clamp-4 break-words text-xs" title={String(f.ids.bio)}>{String(f.ids.bio)}</p>}
                    {details.length > 0 && (
                      <dl className="mt-3 space-y-1 text-xs">
                        {details.map(([k, v]) => (
                          <div key={k} className="flex gap-2">
                            <dt className="shrink-0 capitalize" style={{ color: C.gold }}>{k.replace(/_/g, ' ')}</dt>
                            <dd className="min-w-0 truncate" title={String(v)}>{String(v)}</dd>
                          </div>
                        ))}
                      </dl>
                    )}
                  </li>
                )
              })}
            </ul>
            {found.length > 0 && <p className="mt-4 text-xs">The same username can belong to different people. Check each account before relying on it.</p>}
          </section>
        )}
        </div>
      </main>
    </div>
  )
}

function FileButton({ label, onClick }: { label: string; onClick: () => void }) {
  return (
    <button type="button" onClick={onClick} className="rounded-lg border px-3 py-1.5 text-xs font-semibold transition hover:bg-white/5"
      style={{ borderColor: C.goldBorder, color: C.goldLight }}>
      {label}
    </button>
  )
}

function Gate() {
  const { user, loading } = useAuth()
  const router = useRouter()
  const [enabled, setEnabled] = useState<boolean | null>(null)

  useEffect(() => {
    if (!loading && !user) router.replace('/login')
  }, [loading, user, router])

  const uid = user?.id
  useEffect(() => {
    if (!uid) return
    fetch('/api/username-search').then(r => r.json()).then(d => setEnabled(d.enabled === true)).catch(() => setEnabled(false))
  }, [uid])

  if (loading || !user || enabled === null) {
    return <div className="flex h-screen items-center justify-center text-sm" style={{ background: '#120B07', color: C.text }}>Loading…</div>
  }
  if (!enabled) {
    return (
      <div className="flex h-screen flex-col items-center justify-center gap-4 px-6 text-center text-sm" style={{ background: '#120B07', color: C.text }}>
        <p>Username search is not available for your account.</p>
        <Link href="/workspace" style={{ color: C.gold }}>← Workspace</Link>
      </div>
    )
  }
  return <SearchPage />
}

export default function UsernameSearchShell() {
  return (
    <SessionProvider>
      <AuthProvider>
        <Gate />
      </AuthProvider>
    </SessionProvider>
  )
}
