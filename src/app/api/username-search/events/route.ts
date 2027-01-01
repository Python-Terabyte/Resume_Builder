import { NextRequest, NextResponse } from 'next/server'
import { jsonError, readJsonBody } from '@/lib/security/guard'
import { fetchEvents, getSearchUser, openJob } from '@/lib/username-search'

/** New events of a scan since position `after`. Short on purpose: the scan itself runs in maigret. */
export async function POST(req: NextRequest) {
  const user = await getSearchUser()
  if (!user) return jsonError(403, 'You do not have access to username search.')
  const body = await readJsonBody<{ job?: unknown; after?: unknown }>(req, 4096)
  if (!body.ok) return body.res
  const jobId = openJob(user.uid, body.data.job)
  const after = body.data.after
  if (!jobId) return jsonError(404, 'Search not found.')
  if (!Number.isSafeInteger(after) || (after as number) < 0) return jsonError(400, 'Invalid position.')
  try {
    const res = await fetchEvents(jobId, after as number)
    if (res.status === 404) return jsonError(404, 'Search not found.')
    if (!res.ok) throw new Error(`HTTP ${res.status}`)
    return NextResponse.json(await res.json(), { headers: { 'Cache-Control': 'no-store' } })
  } catch {
    return jsonError(503, 'The search service is not running.')
  }
}
