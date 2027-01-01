import { NextResponse } from 'next/server'
import { consumeEmailVerificationToken, sendVerificationEmail } from '@/lib/email-verification'
import { enforceRateLimits, clientIp, getSessionUser, isEmailVerified, jsonError } from '@/lib/security/guard'

export const dynamic = 'force-dynamic'

/** Link target from the verification email. Redirects to the login page with a status flag. */
export async function GET(req: Request) {
  const url = new URL(req.url)
  const limited = await enforceRateLimits([
    { key: `email-verify:consume:ip:${clientIp(req.headers)}`, limit: 30, windowSec: 900 },
  ])
  const base = (process.env.NEXTAUTH_URL ?? url.origin).replace(/\/$/, '')
  if (limited) return NextResponse.redirect(`${base}/login?verified=0`)
  const ok = await consumeEmailVerificationToken(url.searchParams.get('token') ?? '')
  return NextResponse.redirect(`${base}/login?verified=${ok ? '1' : '0'}`)
}

/** Authenticated "resend verification email". */
export async function POST() {
  const user = await getSessionUser()
  if (!user?.email) return jsonError(401, 'Unauthorized')
  if (await isEmailVerified(user.uid)) return NextResponse.json({ ok: true, alreadyVerified: true })
  await sendVerificationEmail(user.uid, user.email)
  return NextResponse.json({ ok: true })
}
