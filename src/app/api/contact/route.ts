import { NextResponse } from 'next/server'
import { sendContactMessage } from '@/lib/mailer'
import { clientIp, enforceRateLimits, jsonError, readJsonBody } from '@/lib/security/guard'
import { normalizeEmail } from '@/lib/security/validation'

export async function POST(req: Request) {
  // Surface missing env vars immediately in logs
  if (!process.env.RESEND_API_KEY) console.error('[contact] RESEND_API_KEY is not set')
  if (!process.env.CONTACT_EMAIL)  console.error('[contact] CONTACT_EMAIL is not set')

  const limited = await enforceRateLimits([
    { key: `contact:ip:${clientIp(req.headers)}`, limit: 5, windowSec: 3600 },
  ])
  if (limited) return limited

  const body = await readJsonBody<{ name?: unknown; email?: unknown; message?: unknown }>(req, 16 * 1024)
  if (!body.ok) return body.res
  const name = typeof body.data.name === 'string' ? body.data.name.trim().slice(0, 100) : ''
  const email = normalizeEmail(body.data.email)
  const message = typeof body.data.message === 'string' ? body.data.message.trim().slice(0, 5000) : ''

  if (!name || !email || !message) {
    return jsonError(400, 'Name, email, and message are required.')
  }
  if (message.length < 10) return jsonError(400, 'Message is too short.')

  try {
    await sendContactMessage(name, email, message)
    return NextResponse.json({ ok: true })
  } catch (err) {
    console.error('[contact] send failed:', (err as Error)?.message)
    return jsonError(500, 'Could not send your message. Please try again later.')
  }
}
