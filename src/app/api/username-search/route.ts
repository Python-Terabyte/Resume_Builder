import { NextRequest, NextResponse } from 'next/server'
import { enforceRateLimits, jsonError, readJsonBody } from '@/lib/security/guard'
import { getAccess } from '@/lib/search-access'
import { baseUrl, BusyError, getSearchUser, signJob, startScan } from '@/lib/username-search'

export const dynamic = 'force-dynamic'

const MAX_USERNAMES = 5

/** Tells the home screen whether to show the search card and the admin link. */
export async function GET() {
  const access = await getAccess()
  const enabled = baseUrl() !== null && access?.search === true
  return NextResponse.json({ enabled, admin: access?.admin === true }, { headers: { 'Cache-Control': 'no-store' } })
}

/** Starts a background scan and returns its signed job id; the page then polls ./events. */
export async function POST(req: NextRequest) {
  const user = await getSearchUser()
  if (!user) return jsonError(403, 'You do not have access to username search.')

  const body = await readJsonBody<{ usernames?: unknown; allSites?: unknown }>(req, 4096)
  if (!body.ok) return body.res
  const raw = typeof body.data.usernames === 'string' ? body.data.usernames : ''
  const usernames = [...new Set(raw.split(/[\s,]+/).filter(Boolean))]
  if (usernames.length === 0) return jsonError(400, 'Enter at least one username.')
  if (usernames.length > MAX_USERNAMES) return jsonError(400, `Search up to ${MAX_USERNAMES} usernames at a time.`)
  if (usernames.some((u) => u.length > 100)) return jsonError(400, 'That username is too long.')

  const limited = await enforceRateLimits([
    { key: `username-search:${user.uid}:min`, limit: 5, windowSec: 60 },
    { key: `username-search:${user.uid}:day`, limit: 100, windowSec: 86_400 },
  ])
  if (limited) return limited

  try {
    const jobId = await startScan(usernames, body.data.allSites === true)
    return NextResponse.json({ job: signJob(user.uid, jobId) })
  } catch (err) {
    if (err instanceof BusyError) return jsonError(429, 'Too many searches are running. Try again when one has finished.')
    console.error('[username-search] maigret unavailable:', (err as Error).message)
    return jsonError(503, 'The search service is not running.')
  }
}
