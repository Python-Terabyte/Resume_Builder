'use client'

import { useEffect, useState } from 'react'
import { C } from '@/components/HomeShell'
import { SEARCH_SITES, SITE_GROUPS } from '@/lib/search-sites'

const KEY = 'usernameSearchSites'

/** The chosen sites, remembered in this browser. */
export function usePickedSites(): [string[], (sites: string[]) => void] {
  const [picked, setPicked] = useState<string[]>([])
  useEffect(() => {
    try {
      const saved: unknown = JSON.parse(localStorage.getItem(KEY) ?? '[]')
      if (Array.isArray(saved)) setPicked(saved.filter((s) => SEARCH_SITES.has(s)))
    } catch { /* unreadable: start empty */ }
  }, [])
  return [picked, (sites) => { setPicked(sites); localStorage.setItem(KEY, JSON.stringify(sites)) }]
}

export default function SitePicker({ picked, onChange, disabled }: { picked: string[]; onChange: (sites: string[]) => void; disabled: boolean }) {
  const [open, setOpen] = useState<string | null>(null)
  const chosen = new Set(picked)
  const set = (sites: string[], on: boolean) => onChange(on ? [...new Set([...picked, ...sites])] : picked.filter(s => !sites.includes(s)))

  return (
    <fieldset disabled={disabled} className="mt-4 border-t border-white/10 pt-4 disabled:opacity-60">
      <legend className="sr-only">Choose sites</legend>
      <div className="mb-3 flex items-center justify-between gap-3 text-sm">
        <span>{picked.length === 0 ? 'Choose at least one site.' : `${picked.length} ${picked.length === 1 ? 'site' : 'sites'} chosen`}</span>
        <span className="flex gap-4 text-xs font-semibold" style={{ color: C.goldLight }}>
          <button type="button" onClick={() => onChange([...SEARCH_SITES])} className="hover:underline">Select all</button>
          <button type="button" onClick={() => onChange([])} className="hover:underline">Clear</button>
        </span>
      </div>
      <div className="grid items-start gap-2 sm:grid-cols-2">
        {SITE_GROUPS.map(g => {
          const count = g.sites.filter(s => chosen.has(s)).length
          const expanded = open === g.name
          return (
            <div key={g.name} className="rounded-xl border border-white/10 p-3 text-sm">
              <div className="flex items-center justify-between gap-2">
                <label className="flex min-w-0 cursor-pointer items-center gap-2 font-semibold text-white">
                  <input type="checkbox" checked={count === g.sites.length} ref={el => { if (el) el.indeterminate = count > 0 && count < g.sites.length }}
                    onChange={() => set(g.sites, count < g.sites.length)} className="accent-[#C9A84C]" />
                  <span className="truncate">{g.name}</span>
                </label>
                <button type="button" aria-expanded={expanded} aria-label={`${expanded ? 'Hide' : 'Show'} ${g.name} sites`} onClick={() => setOpen(expanded ? null : g.name)}
                  className="shrink-0 text-xs hover:underline" style={{ color: C.goldLight }}>
                  {count}/{g.sites.length} {expanded ? '▴' : '▾'}
                </button>
              </div>
              {expanded && (
                <div className="mt-3 grid grid-cols-2 gap-x-3 gap-y-2 border-t border-white/10 pt-3 text-xs">
                  {g.sites.map(s => (
                    <label key={s} className="flex min-w-0 cursor-pointer items-center gap-2">
                      <input type="checkbox" checked={chosen.has(s)} onChange={e => set([s], e.target.checked)} className="accent-[#C9A84C]" />
                      <span className="truncate">{s}</span>
                    </label>
                  ))}
                </div>
              )}
            </div>
          )
        })}
      </div>
    </fieldset>
  )
}
