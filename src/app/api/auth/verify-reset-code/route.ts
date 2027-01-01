import { NextResponse } from 'next/server'
import { Timestamp } from 'firebase-admin/firestore'
import { adminDb } from '@/lib/firebase-admin'
import { generateToken, hmacHex, safeEqual } from '@/lib/security/crypto'
import { clientIp, enforceRateLimits, jsonError, readJsonBody } from '@/lib/security/guard'
import { normalizeEmail } from '@/lib/security/validation'

const MAX_CODE_ATTEMPTS = 5

export async function POST(req: Request) {
  const body = await readJsonBody<{ email?: unknown; code?: unknown }>(req, 4 * 1024)
  if (!body.ok) return body.res
  const email = normalizeEmail(body.data.email)
  const code = typeof body.data.code === 'string' ? body.data.code.trim() : ''
  if (!email || !code) return jsonError(400, 'Email and code are required.')

  const emailKey = hmacHex('pwreset-id', email)
  const limited = await enforceRateLimits([
    { key: `pwreset:verify:email:${emailKey}`, limit: 10, windowSec: 900 },
    { key: `pwreset:verify:ip:${clientIp(req.headers)}`, limit: 30, windowSec: 900 },
  ])
  if (limited) return limited

  try {
    const db = adminDb()
    const ref = db.collection('passwordResets').doc(emailKey)
    const resetToken = generateToken()

    const outcome = await db.runTransaction(async (tx) => {
      const snap = await tx.get(ref)
      if (!snap.exists) return 'missing' as const
      const data = snap.data() as { codeHash: string; attempts: number; expiresAt: Timestamp }
      if (data.expiresAt.toMillis() < Date.now()) {
        tx.delete(ref)
        return 'expired' as const
      }
      if (data.attempts >= MAX_CODE_ATTEMPTS) {
        tx.delete(ref)
        return 'locked' as const
      }
      if (!safeEqual(data.codeHash, hmacHex('pwreset-otp', `${emailKey}:${code}`))) {
        const attempts = data.attempts + 1
        if (attempts >= MAX_CODE_ATTEMPTS) tx.delete(ref)
        else tx.update(ref, { attempts })
        return attempts >= MAX_CODE_ATTEMPTS ? ('locked' as const) : ('wrong' as const)
      }
      // Success: the OTP is consumed; a single-use reset token (stored hashed) replaces it.
      tx.update(ref, {
        verified: true,
        codeHash: '',
        resetTokenHash: hmacHex('pwreset-token', `${emailKey}:${resetToken}`),
      })
      return 'ok' as const
    })

    switch (outcome) {
      case 'ok': return NextResponse.json({ ok: true, resetToken })
      case 'wrong': return jsonError(400, 'Incorrect code. Please try again.')
      case 'locked': return jsonError(400, 'Too many incorrect attempts. Please request a new code.')
      case 'expired': return jsonError(400, 'Code has expired. Please request a new one.')
      default: return jsonError(400, 'No reset code found. Please request a new one.')
    }
  } catch (err) {
    console.error('[verify-reset-code] failed:', (err as Error)?.message)
    return jsonError(500, 'Verification failed. Please try again.')
  }
}
