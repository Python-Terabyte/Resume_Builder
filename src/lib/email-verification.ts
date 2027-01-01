import { Timestamp } from 'firebase-admin/firestore'
import { adminAuth, adminDb } from '@/lib/firebase-admin'
import { sendEmailVerification } from '@/lib/mailer'
import { autoAcceptPendingInvitations } from '@/lib/document-permissions'
import { generateToken, hmacHex } from '@/lib/security/crypto'
import { rateLimit } from '@/lib/security/ratelimit'

const TTL_MS = 24 * 60 * 60 * 1000
const COLLECTION = 'emailVerifications'

function baseUrl(): string {
  return (process.env.NEXTAUTH_URL ?? 'http://localhost:3000').replace(/\/$/, '')
}

/** Creates a single-use verification token (stored hashed) and returns the raw token. */
export async function createEmailVerificationToken(uid: string, email: string): Promise<string> {
  const token = generateToken()
  await adminDb().collection(COLLECTION).doc(hmacHex('email-verify', token)).set({
    uid,
    email: email.toLowerCase(),
    createdAt: Timestamp.now(),
    expiresAt: Timestamp.fromMillis(Date.now() + TTL_MS),
  })
  return token
}

/** Sends a verification email. At most one per user per 24 h unless `force`. Never throws. */
export async function sendVerificationEmail(uid: string, email: string, opts: { force?: boolean } = {}): Promise<boolean> {
  try {
    if (!opts.force) {
      const r = await rateLimit(`email-verify:send:${uid}`, 1, 24 * 60 * 60, { failOpen: false })
      if (!r.allowed) return false
    }
    const token = await createEmailVerificationToken(uid, email)
    await sendEmailVerification(email, `${baseUrl()}/api/auth/verify-email?token=${encodeURIComponent(token)}`)
    return true
  } catch (err) {
    console.error('[email-verification] send failed:', (err as Error)?.message)
    return false
  }
}

/** Consumes a token. Returns true when the account's email is now verified. */
export async function consumeEmailVerificationToken(token: string): Promise<boolean> {
  if (!token || token.length > 200) return false
  const ref = adminDb().collection(COLLECTION).doc(hmacHex('email-verify', token))
  const snap = await ref.get()
  if (!snap.exists) return false
  const data = snap.data() as { uid: string; email: string; expiresAt: Timestamp }
  await ref.delete() // single use, even if the checks below fail
  if (data.expiresAt.toMillis() < Date.now()) return false
  try {
    const user = await adminAuth().getUser(data.uid)
    if (!user.email || user.email.toLowerCase() !== data.email) return false // email changed since issue
    if (!user.emailVerified) await adminAuth().updateUser(data.uid, { emailVerified: true })
    await autoAcceptPendingInvitations(data.uid, data.email)
    return true
  } catch {
    return false
  }
}
