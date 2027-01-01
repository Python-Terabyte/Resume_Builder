import { NextRequest, NextResponse } from 'next/server'
import { enforceRateLimits, jsonError, readJsonBody } from '@/lib/security/guard'
import { getSearchUser } from '@/lib/username-search'
import { searchPeople } from '@/lib/people-search'

const text = (v: unknown) => (typeof v === 'string' ? v.trim().replace(/\s+/g, ' ') : '')

/** Public profiles by a person's name, grouped by site. */
export async function POST(req: NextRequest) {
  const user = await getSearchUser()
  if (!user) return jsonError(403, 'You do not have access to this search.')
  const body = await readJsonBody<{ name?: unknown; location?: unknown; work?: unknown }>(req, 4096)
  if (!body.ok) return body.res
  const name = text(body.data.name)
  const hints = { location: text(body.data.location), work: text(body.data.work) }
  if (name.length < 2 || name.length > 100) return jsonError(400, 'Enter a name of 2 to 100 characters.')
  if (hints.location.length > 100 || hints.work.length > 100) return jsonError(400, 'A filter can have up to 100 characters.')
  const limited = await enforceRateLimits([
    { key: `people-search:${user.uid}:min`, limit: 10, windowSec: 60 },
    { key: `people-search:${user.uid}:day`, limit: 200, windowSec: 86_400 },
  ])
  if (limited) return limited
  return NextResponse.json({ groups: await searchPeople(name, hints) }, { headers: { 'Cache-Control': 'no-store' } })
}
