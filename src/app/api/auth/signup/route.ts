import { NextResponse } from 'next/server'
import { adminAuth } from '@/lib/firebase-admin'
import { sendVerificationEmail } from '@/lib/email-verification'
import { clientIp, enforceRateLimits, jsonError, readJsonBody } from '@/lib/security/guard'
import { normalizeEmail, validateNewPassword } from '@/lib/security/validation'

export async function POST(req: Request) {
  const limited = await enforceRateLimits([
    { key: `signup:ip:${clientIp(req.headers)}`, limit: 10, windowSec: 3600 },
  ])
  if (limited) return limited

  const body = await readJsonBody<{ email?: unknown; password?: unknown; name?: unknown }>(req)
  if (!body.ok) return body.res

  const email = normalizeEmail(body.data.email)
  if (!email) return jsonError(400, 'Please enter a valid email address.')
  const pwError = validateNewPassword(body.data.password)
  if (pwError) return jsonError(400, pwError)
  const name = typeof body.data.name === 'string' ? body.data.name.trim().slice(0, 100) : ''

  try {
    const user = await adminAuth().createUser({
      email,
      password: body.data.password as string,
      displayName: name || undefined,
      emailVerified: false,
    })
    // Best effort: signup must not fail because the verification email could not be sent.
    await sendVerificationEmail(user.uid, email, { force: true })
    return NextResponse.json({ uid: user.uid })
  } catch (err: unknown) {
    const code = (err as { code?: string })?.code ?? ''
    const message = humanizeAdminError(code)
    if (!message) console.error('[signup] failed:', code || (err as Error)?.name)
    return jsonError(400, message ?? 'Sign up failed. Please try again.')
  }
}

function humanizeAdminError(code: string): string | null {
  switch (code) {
    case 'auth/email-already-exists': return 'An account with that email already exists.'
    case 'auth/invalid-email': return 'That email address is invalid.'
    case 'auth/invalid-password':
    case 'auth/weak-password': return 'Password is too weak. Use at least 8 characters.'
    default: return null
  }
}
