/**
 * Server-side client for the maigret service (see maigret/). The browser only talks to BrandFox;
 * every call to maigret goes through these helpers.
 */
import type { SessionUser } from '@/lib/security/guard'
import { getAccess } from '@/lib/search-access'
import { hmacHex, safeEqual } from '@/lib/security/crypto'

const isProd = () => process.env.NODE_ENV === 'production'

/** Forgives what goes wrong when the address is pasted by hand: spaces, a final slash, no https://. */
export function baseUrl(): string | null {
  const url = (process.env.MAIGRET_URL?.trim() || (isProd() ? '' : 'http://127.0.0.1:5000')).replace(/\/+$/, '')
  if (!url) return null
  return /^https?:\/\//i.test(url) ? url : `https://${url}`
}

/** The signed-in user if they may search (see search-access.ts) and maigret is configured, else null. */
export async function getSearchUser(): Promise<SessionUser | null> {
  if (!baseUrl()) return null
  const access = await getAccess()
  return access?.search ? access.user : null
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
  const password = process.env.MAIGRET_WEB_PASSWORD?.trim()
  if (password) headers.set('Authorization', `Basic ${Buffer.from(`brandfox:${password}`).toString('base64')}`)
  return fetch(`${base}${path}`, { ...init, headers, cache: 'no-store', redirect: 'manual' })
}

/** The service answered, but the setup is wrong. The message is safe to show. */
export class SetupError extends Error {}

/** maigret's POST routes need its CSRF token and the session cookie that goes with it. */
async function post(path: string, form: [string, string][] = []): Promise<Response> {
  const page = await request('/', { signal: AbortSignal.timeout(15_000) })
  const token = /name="csrf_token" value="([^"]+)"/.exec(await page.text())?.[1]
  if (page.status === 401) throw new SetupError('The search service refused the password. MAIGRET_WEB_PASSWORD must be the same in Vercel and on the search server.')
  if (!page.ok || !token) throw new SetupError(`The address in MAIGRET_URL did not answer like the search service (HTTP ${page.status}).`)
  const cookie = page.headers.getSetCookie().map((c) => c.split(';')[0]).join('; ')
  return request(path, {
    method: 'POST',
    headers: { Cookie: cookie },
    body: new URLSearchParams([...form, ['csrf_token', token]]),
    signal: AbortSignal.timeout(15_000),
  })
}

/** maigret already runs as many searches as it allows. */
export class BusyError extends Error {}

/** Searches the popular sites, all sites, or only the given ones (maigret's names). */
export async function startScan(usernames: string[], scope: 'popular' | 'all' | string[]): Promise<string> {
  const form: [string, string][] = [['usernames', usernames.join(' ')], ['background', '1']]
  if (scope === 'all') form.push(['mode', 'full'])
  else if (scope !== 'popular') form.push(...scope.map((s): [string, string] => ['sites', s]))
  const res = await post('/api/scan', form)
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
