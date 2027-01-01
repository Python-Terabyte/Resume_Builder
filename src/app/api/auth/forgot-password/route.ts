import { NextResponse } from 'next/server'
import { Timestamp } from 'firebase-admin/firestore'
import { adminAuth, adminDb } from '@/lib/firebase-admin'
import { sendPasswordResetCode } from '@/lib/mailer'
import { generateOtp, hmacHex } from '@/lib/security/crypto'
import { clientIp, enforceRateLimits, jsonError, readJsonBody } from '@/lib/security/guard'
import { normalizeEmail } from '@/lib/security/validation'

const CODE_TTL_MS = 10 * 60 * 1000

export async function POST(req: Request) {
  if (!process.env.RESEND_API_KEY) console.error('[forgot-password] RESEND_API_KEY is not set')

  const body = await readJsonBody<{ email?: unknown }>(req, 4 * 1024)
  if (!body.ok) return body.res
  const email = normalizeEmail(body.data.email)
  if (!email) return jsonError(400, 'Email is required.')

  const emailKey = hmacHex('pwreset-id', email)

  // Limits are applied BEFORE the account lookup and identically for every address, so the
  // response never reveals whether an account exists.
  const limited = await enforceRateLimits([
    { key: `pwreset:request:email:${emailKey}`, limit: 1, windowSec: 60 },
    { key: `pwreset:request:email-hour:${emailKey}`, limit: 5, windowSec: 3600 },
    { key: `pwreset:request:ip:${clientIp(req.headers)}`, limit: 20, windowSec: 3600 },
  ])
  if (limited) return limited

  try {
    try {
      await adminAuth().getUserByEmail(email)
    } catch {
      return NextResponse.json({ ok: true }) // don't reveal that the account is missing
    }

    const code = generateOtp()
    const db = adminDb()
    await db.collection('passwordResets').doc(emailKey).set({
      codeHash: hmacHex('pwreset-otp', `${emailKey}:${code}`),
      attempts: 0,
      verified: false,
      createdAt: Timestamp.now(),
      expiresAt: Timestamp.fromMillis(Date.now() + CODE_TTL_MS),
    })
    // Legacy documents were keyed by raw email and held the plaintext code: remove if present.
    await db.collection('passwordResets').doc(email).delete().catch(() => {})

    try {
      await sendPasswordResetCode(email, code)
    } catch (err) {
      // Delivery failures are logged but not surfaced: surfacing them would reveal account existence.
      console.error('[forgot-password] send failed:', (err as Error)?.message)
    }
    return NextResponse.json({ ok: true })
  } catch (err) {
    console.error('[forgot-password] failed:', (err as Error)?.message)
    return jsonError(500, 'Something went wrong. Please try again.')
  }
}
