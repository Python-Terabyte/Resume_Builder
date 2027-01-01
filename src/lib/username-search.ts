/**
 * Server-side client for the maigret service (see maigret/). The browser only talks to BrandFox;
 * every call to maigret goes through these helpers.
 */
import { getSessionUser, isEmailVerified, type SessionUser } from '@/lib/security/guard'
import { hmacHex, safeEqual } from '@/lib/security/crypto'

const isProd = () => process.env.NODE_ENV === 'production'

function baseUrl(): string | null {
  const url = process.env.MAIGRET_URL || (isProd() ? '' : 'http://127.0.0.1:5000')
  return url.replace(/\/+$/, '') || null
}

/**
 * The signed-in user if they may search, else null. Anyone can sign up for BrandFox, so in
 * production only verified emails listed in MAIGRET_ALLOWED_EMAILS are let in. In development an
 * empty list lets every signed-in user in.
 */
export async function getSearchUser(): Promise<SessionUser | null> {
  const user = await getSessionUser()
  if (!user || !baseUrl()) return null
  const allowed = (process.env.MAIGRET_ALLOWED_EMAILS ?? '').split(',').map((e) => e.trim().toLowerCase()).filter(Boolean)
  if (allowed.length === 0) return isProd() ? null : user
  if (!user.email || !allowed.includes(user.email.toLowerCase())) return null
  return (await isEmailVerified(user.uid)) ? user : null
}

/** Ties a scan to the user who started it, so a leaked id is useless to anyone else. */
export function signJob(uid: string, jobId: string): string {
  return `${jobId}.${hmacHex('username-search-job', `${uid}:${jobId}`)}`
}

/** Returns the maigret job id if this user started the job, else null. */
export function openJob(uid: string, job: unknown): string | null {
  if (typeof job !== 'string') return null
  const jobId = job.split('.')[0]!
  return /^[0-9a-f]{32}$/.test(jobId) && safeEqual(job, signJob(uid, jobId)) ? jobId : null
}

export function isReportFile(file: unknown): file is string {
  return typeof file === 'string' && /^(combined_graph\.html|report_[^/\\]+\.(csv|json|pdf|html))$/.test(file)
}

function request(path: string, init: RequestInit = {}): Promise<Response> {
  const base = baseUrl()
  if (!base) throw new Error('MAIGRET_URL is not set')
  const headers = new Headers(init.headers)
  const password = process.env.MAIGRET_WEB_PASSWORD
  if (password) headers.set('Authorization', `Basic ${Buffer.from(`brandfox:${password}`).toString('base64')}`)
  return fetch(`${base}${path}`, { ...init, headers, cache: 'no-store', redirect: 'manual' })
}

/** maigret's POST routes need its CSRF token and the session cookie that goes with it. */
async function post(path: string, form: Record<string, string> = {}): Promise<Response> {
  const page = await request('/', { signal: AbortSignal.timeout(15_000) })
  const token = /name="csrf_token" value="([^"]+)"/.exec(await page.text())?.[1]
  if (!page.ok || !token) throw new Error(`unexpected reply from maigret (HTTP ${page.status})`)
  const cookie = page.headers.getSetCookie().map((c) => c.split(';')[0]).join('; ')
  return request(path, {
    method: 'POST',
    headers: { Cookie: cookie },
    body: new URLSearchParams({ ...form, csrf_token: token }),
    signal: AbortSignal.timeout(15_000),
  })
}

/** maigret already runs as many searches as it allows. */
export class BusyError extends Error {}

export async function startScan(usernames: string[], allSites: boolean): Promise<string> {
  const res = await post('/api/scan', { usernames: usernames.join(' '), background: '1', ...(allSites ? { mode: 'full' } : {}) })
  if (res.status === 429) throw new BusyError('busy')
  if (!res.ok) throw new Error(`scan refused (HTTP ${res.status})`)
  return ((await res.json()) as { job_id: string }).job_id
}

export async function stopScan(jobId: string): Promise<void> {
  await post(`/api/scan/${jobId}/stop`)
}

export const fetchEvents = (jobId: string, after: number) =>
  request(`/api/scan/${jobId}/events?after=${after}`, { signal: AbortSignal.timeout(15_000) })

export const fetchReport = (jobId: string, file: string) =>
  request(`/reports/search_${jobId}/${encodeURIComponent(file)}`, { signal: AbortSignal.timeout(60_000) })
