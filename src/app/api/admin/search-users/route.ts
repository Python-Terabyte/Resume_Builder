import { NextRequest, NextResponse } from 'next/server'
import { enforceRateLimits, jsonError, readJsonBody } from '@/lib/security/guard'
import { normalizeEmail } from '@/lib/security/validation'
import { addSearchUser, getAccess, listSearchUsers, removeSearchUser } from '@/lib/search-access'

/**
 * { action: 'list' } | { action: 'add' | 'remove', email }. Always answers with the current list.
 * POST also for listing: the PWA service worker caches GET /api responses, and emails are private.
 */
export async function POST(req: NextRequest) {
  const access = await getAccess()
  if (!access?.admin) return jsonError(403, 'Only the administrator can do this.')
  const body = await readJsonBody<{ action?: unknown; email?: unknown }>(req, 4096)
  if (!body.ok) return body.res
  const { action } = body.data
  try {
    if (action === 'add' || action === 'remove') {
      const email = normalizeEmail(body.data.email)
      if (!email) return jsonError(400, 'Enter a valid email address.')
      const limited = await enforceRateLimits([{ key: `admin:search-users:${access.user.uid}`, limit: 60, windowSec: 60 }])
      if (limited) return limited
      await (action === 'add' ? addSearchUser(email) : removeSearchUser(email))
    } else if (action !== 'list') {
      return jsonError(400, 'Unknown action.')
    }
    return NextResponse.json({ users: await listSearchUsers() }, { headers: { 'Cache-Control': 'no-store' } })
  } catch (err) {
    console.error('[admin/search-users]', (err as Error).message)
    return jsonError(500, 'The list could not be loaded or saved. Please try again.')
  }
}
