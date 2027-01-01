'use client'

import Image from 'next/image'
import Link from 'next/link'
import { useEffect, useState } from 'react'
import { useRouter } from 'next/navigation'
import { SessionProvider } from 'next-auth/react'
import { AuthProvider, useAuth } from '@/lib/AuthContext'
import { C } from '@/components/HomeShell'

interface SearchUser { email: string; addedAt: number }

const card = { background: C.matteCard, border: `1px solid ${C.chocBorder}` }

/** The server decides who is admin: everyone else gets 403 here. */
async function call(body: { action: 'list' | 'add' | 'remove'; email?: string }) {
  const res = await fetch('/api/admin/search-users', {
    method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body),
  }).catch(() => null)
  const data = await res?.json().catch(() => null)
  if (!res?.ok) throw Object.assign(new Error(data?.error ?? 'Connection problem. Please try again.'), { status: res?.status })
  return data.users as SearchUser[]
}

function Portal() {
  const { user, loading } = useAuth()
  const router = useRouter()
  const [users, setUsers] = useState<SearchUser[] | null>(null)
  const [denied, setDenied] = useState(false)
  const [email, setEmail] = useState('')
  const [confirming, setConfirming] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const [message, setMessage] = useState<{ error: boolean; text: string } | null>(null)

  async function run(body: Parameters<typeof call>[0], done?: string) {
    setBusy(true)
    setMessage(null)
    try {
      setUsers(await call(body))
      if (done) setMessage({ error: false, text: done })
      return true
    } catch (err) {
      if ((err as { status?: number }).status === 403) setDenied(true)
      setMessage({ error: true, text: (err as Error).message })
      return false
    } finally {
      setBusy(false)
      setConfirming(null)
    }
  }

  useEffect(() => {
    if (!loading && !user) router.replace('/login')
  }, [loading, user, router])

  const uid = user?.id
  useEffect(() => {
    if (uid) void run({ action: 'list' })
  }, [uid])

  async function add(e: React.FormEvent) {
    e.preventDefault()
    const value = email.trim()
    if (value && await run({ action: 'add', email: value }, `${value} can now use Username Search.`)) setEmail('')
  }

  if (denied) {
    return (
      <div className="flex h-screen flex-col items-center justify-center gap-4 px-6 text-center text-sm" style={{ background: '#120B07', color: C.text }}>
        <p>This page is only for the administrator.</p>
        <Link href="/workspace" style={{ color: C.gold }}>← Workspace</Link>
      </div>
    )
  }
  if (loading || !user || (!users && !message)) {
    return <div className="flex h-screen items-center justify-center text-sm" style={{ background: '#120B07', color: C.text }}>Loading…</div>
  }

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

      <main className="relative z-10 mx-auto w-full max-w-2xl flex-1 px-4 py-10 sm:px-6 sm:py-14">
        <div className="mb-8 text-center">
          <div className="mb-2 text-xs font-semibold uppercase tracking-widest" style={{ color: C.oceanLight }}>Admin</div>
          <h1 className="text-2xl font-bold text-white sm:text-3xl">Username Search access</h1>
          <p className="mt-2 text-sm">Changes apply immediately. People need a BrandFox account with this email, and the email must be verified.</p>
        </div>

        <form onSubmit={add} className="rounded-2xl p-5 sm:p-6" style={{ ...card, borderTop: `3px solid ${C.gold}` }}>
          <label htmlFor="email" className="mb-2 block text-sm font-semibold text-white">Give someone access</label>
          <div className="flex flex-col gap-3 sm:flex-row">
            <input
              id="email" type="email" required value={email} onChange={e => setEmail(e.target.value)} placeholder="name@example.com" autoComplete="off"
              className="min-w-0 flex-1 rounded-lg border border-white/15 bg-[#120B07] px-3 py-2.5 text-sm text-white outline-none placeholder:text-white/40 focus:ring-2 focus:ring-[#C9A84C]"
            />
            <button type="submit" disabled={busy || !email.trim()} className="rounded-lg px-6 py-2.5 text-sm font-semibold text-white transition hover:brightness-110 disabled:opacity-50"
              style={{ background: `linear-gradient(135deg, ${C.chocMid} 0%, ${C.gold} 100%)` }}>
              Add
            </button>
          </div>
        </form>

        {message && (
          <div role={message.error ? 'alert' : 'status'}
            className={`mt-5 break-words rounded-xl border px-4 py-3 text-sm ${message.error ? 'border-red-400/30 bg-red-500/10 text-red-200' : 'border-emerald-400/30 bg-emerald-500/10 text-emerald-200'}`}>
            {message.text}
          </div>
        )}

        <section className="mt-5 rounded-2xl p-5 sm:p-6" style={card} aria-labelledby="people">
          <h2 id="people" className="mb-3 text-base font-bold text-white">People with access</h2>
          <ul className="divide-y divide-white/10">
            <li className="flex items-center justify-between gap-3 py-3 text-sm">
              <span className="min-w-0 truncate">{user.email}</span>
              <span className="shrink-0 text-xs font-semibold" style={{ color: C.gold }}>Admin</span>
            </li>
            {users?.map(u => (
              <li key={u.email} className="flex items-center justify-between gap-3 py-3 text-sm">
                <div className="min-w-0">
                  <div className="truncate">{u.email}</div>
                  <div className="text-xs opacity-70">Added {new Date(u.addedAt).toLocaleDateString()}</div>
                </div>
                {confirming === u.email ? (
                  <div className="flex shrink-0 gap-2">
                    <button type="button" disabled={busy} onClick={() => run({ action: 'remove', email: u.email }, `${u.email} no longer has access.`)}
                      className="rounded-lg border border-red-400/40 px-3 py-1.5 text-xs font-semibold text-red-200 transition hover:bg-red-500/10 disabled:opacity-50">
                      Confirm
                    </button>
                    <button type="button" onClick={() => setConfirming(null)} className="rounded-lg border border-white/15 px-3 py-1.5 text-xs transition hover:bg-white/5">Cancel</button>
                  </div>
                ) : (
                  <button type="button" onClick={() => setConfirming(u.email)} aria-label={`Remove ${u.email}`}
                    className="shrink-0 rounded-lg border border-white/15 px-3 py-1.5 text-xs transition hover:bg-white/5">
                    Remove
                  </button>
                )}
              </li>
            ))}
          </ul>
          {users?.length === 0 && <p className="pt-3 text-sm opacity-80">No one else has access yet.</p>}
        </section>
      </main>
    </div>
  )
}

export default function AdminShell() {
  return (
    <SessionProvider>
      <AuthProvider>
        <Portal />
      </AuthProvider>
    </SessionProvider>
  )
}
