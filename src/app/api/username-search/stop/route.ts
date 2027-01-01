import { NextRequest, NextResponse } from 'next/server'
import { jsonError, readJsonBody } from '@/lib/security/guard'
import { getSearchUser, openJob, stopScan } from '@/lib/username-search'

export async function POST(req: NextRequest) {
  const user = await getSearchUser()
  if (!user) return jsonError(403, 'You do not have access to username search.')
  const body = await readJsonBody<{ job?: unknown }>(req, 4096)
  if (!body.ok) return body.res
  const jobId = openJob(user.uid, body.data.job)
  if (!jobId) return jsonError(404, 'Search not found.')
  try {
    await stopScan(jobId)
  } catch {
    return jsonError(503, 'The search service is not running.')
  }
  return NextResponse.json({ ok: true })
}
