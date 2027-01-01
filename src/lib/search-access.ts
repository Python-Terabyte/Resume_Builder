/**
 * Who may use Username Search: the admin (ADMIN_EMAIL) and the emails the admin adds on /admin.
 * The list lives in Firestore, so changes apply at once, without a deployment.
 */
import { adminDb } from '@/lib/firebase-admin'
import { getSessionUser, verifiedEmail, type SessionUser } from '@/lib/security/guard'
import { normalizeEmail } from '@/lib/security/validation'

const COLLECTION = 'searchUsers'

const docFor = (email: string) => adminDb().collection(COLLECTION).doc(encodeURIComponent(email))

export interface Access { user: SessionUser; admin: boolean; search: boolean }

/** Checked on every request, so removing someone also takes effect at once. Errors deny access. */
export async function getAccess(): Promise<Access | null> {
  const user = await getSessionUser()
  if (!user) return null
  const email = await verifiedEmail(user.uid)
  if (!email) return { user, admin: false, search: false }
  const admin = email === normalizeEmail(process.env.ADMIN_EMAIL)
  if (admin) return { user, admin, search: true }
  try {
    return { user, admin, search: (await docFor(email).get()).exists }
  } catch (err) {
    console.error('[search-access] lookup failed:', (err as Error).message)
    return { user, admin, search: false }
  }
}

export interface SearchUser { email: string; addedAt: number }

export async function listSearchUsers(): Promise<SearchUser[]> {
  const snap = await adminDb().collection(COLLECTION).get()
  return snap.docs.map((d) => d.data() as SearchUser)
    .map(({ email, addedAt }) => ({ email, addedAt }))
    .sort((a, b) => a.email.localeCompare(b.email))
}

export async function addSearchUser(email: string): Promise<void> {
  await docFor(email).set({ email, addedAt: Date.now() })
}

export async function removeSearchUser(email: string): Promise<void> {
  await docFor(email).delete()
}
