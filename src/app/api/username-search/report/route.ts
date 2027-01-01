import { NextRequest } from 'next/server'
import { jsonError, readJsonBody } from '@/lib/security/guard'
import { fetchReport, getSearchUser, isReportFile, openJob } from '@/lib/username-search'

/** POST, not GET: the PWA service worker caches GET /api responses, and these are private. */
export async function POST(req: NextRequest) {
  const user = await getSearchUser()
  if (!user) return jsonError(403, 'You do not have access to username search.')
  const body = await readJsonBody<{ job?: unknown; file?: unknown }>(req, 4096)
  if (!body.ok) return body.res
  const jobId = openJob(user.uid, body.data.job)
  const file = body.data.file
  if (!jobId || !isReportFile(file)) return jsonError(404, 'Report not found.')
  try {
    const res = await fetchReport(jobId, file)
    if (!res.ok) return jsonError(404, 'Report not found.')
    return new Response(res.body, {
      headers: {
        'Content-Type': 'application/octet-stream',
        // Always a download: report HTML holds scraped text and must not run on our origin.
        'Content-Disposition': `attachment; filename*=UTF-8''${encodeURIComponent(file)}`,
        'Cache-Control': 'no-store',
      },
    })
  } catch {
    return jsonError(503, 'The search service is not running.')
  }
}
