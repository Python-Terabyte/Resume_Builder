import { NextResponse } from 'next/server'
import { Timestamp } from 'firebase-admin/firestore'
import { adminAuth, adminDb } from '@/lib/firebase-admin'
import { hmacHex, safeEqual } from '@/lib/security/crypto'
import { clientIp, enforceRateLimits, jsonError, readJsonBody } from '@/lib/security/guard'
import { normalizeEmail, validateNewPassword } from '@/lib/security/validation'

export async function POST(req: Request) {
  const body = await readJsonBody<{ email?: unknown; newPassword?: unknown; resetToken?: unknown }>(req, 4 * 1024)
  if (!body.ok) return body.res
  const email = normalizeEmail(body.data.email)
  const resetToken = typeof body.data.resetToken === 'string' ? body.data.resetToken : ''
  if (!email || !body.data.newPassword || !resetToken) {
    return jsonError(400, 'Email, reset token and new password are required.')
  }
  const pwError = validateNewPassword(body.data.newPassword)
  if (pwError) return jsonError(400, pwError)

  const emailKey = hmacHex('pwreset-id', email)
  const limited = await enforceRateLimits([
    { key: `pwreset:reset:email:${emailKey}`, limit: 10, windowSec: 900 },
    { key: `pwreset:reset:ip:${clientIp(req.headers)}`, limit: 30, windowSec: 900 },
  ])
  if (limited) return limited

  try {
    const db = adminDb()
    const ref = db.collection('passwordResets').doc(emailKey)

    // Consume the reset session atomically so the token is single use.
    const outcome = await db.runTransaction(async (tx) => {
      const snap = await tx.get(ref)
      if (!snap.exists) return 'missing' as const
      const data = snap.data() as { verified?: boolean; resetTokenHash?: string; expiresAt: Timestamp }
      if (data.expiresAt.toMillis() < Date.now()) {
        tx.delete(ref)
        return 'expired' as const
      }
      if (!data.verified || !data.resetTokenHash) return 'unverified' as const
      if (!safeEqual(data.resetTokenHash, hmacHex('pwreset-token', `${emailKey}:${resetToken}`))) return 'invalid' as const
      tx.delete(ref)
      return 'ok' as const
    })

    if (outcome === 'expired') return jsonError(400, 'Reset session expired. Please start over.')
    if (outcome !== 'ok') return jsonError(400, 'Reset session not found or invalid. Please start over.')

    const user = await adminAuth().getUserByEmail(email)
    // Completing a reset proves control of the mailbox, so the email is marked verified.
    await adminAuth().updateUser(user.uid, { password: body.data.newPassword as string, emailVerified: true })
    await adminAuth().revokeRefreshTokens(user.uid)

    return NextResponse.json({ ok: true })
  } catch (err) {
    console.error('[reset-password] failed:', (err as Error)?.message)
    return jsonError(500, 'Password reset failed. Please try again.')
  }
}
