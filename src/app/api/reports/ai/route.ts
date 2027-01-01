import Anthropic from '@anthropic-ai/sdk'
import { NextRequest } from 'next/server'
import { getSessionUser, readJsonBody } from '@/lib/security/guard'
import { rateLimit, retryAfterSeconds } from '@/lib/security/ratelimit'
import { describeError } from '@/lib/security/redact'
import {
  buildReportPrompt,
  isReportAIAction,
  isReportAITone,
  MAX_AI_CONTENT_CHARS,
} from '@/lib/report-ai-prompts'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'
export const maxDuration = 60

const MAX_BODY_BYTES = 1024 * 1024 // content is truncated server-side; this only bounds parsing cost
const UPSTREAM_TIMEOUT_MS = 55_000

function envInt(name: string, fallback: number): number {
  const n = Number.parseInt(process.env[name] ?? '', 10)
  return Number.isFinite(n) && n >= 0 ? n : fallback
}

// Legacy contract: plain-text bodies for errors (the client reads `await res.text()`).
function textResponse(status: number, message: string, headers: Record<string, string> = {}) {
  return new Response(message, {
    status,
    headers: { 'Content-Type': 'text/plain; charset=utf-8', 'Cache-Control': 'no-store', ...headers },
  })
}

function mapProviderError(err: unknown): Response {
  const status = (err as { status?: number })?.status
  console.error('[reports/ai] provider error:', describeError(err))
  if (status === 429) return textResponse(429, 'The AI provider is busy. Please try again shortly.', { 'Retry-After': '10' })
  if (status === 401 || status === 403) return textResponse(503, 'AI service is temporarily unavailable.')
  if ((err as Error)?.name === 'APIUserAbortError') return textResponse(499, 'Request cancelled.')
  return textResponse(502, 'AI generation failed. Please try again.')
}

export async function POST(req: NextRequest) {
  const user = await getSessionUser()
  if (!user) return textResponse(401, 'Unauthorized')

  if (!process.env.ANTHROPIC_API_KEY) {
    return textResponse(503, 'AI features not configured. Add ANTHROPIC_API_KEY to your environment variables.')
  }

  const parsed = await readJsonBody<{ action?: unknown; content?: unknown; tone?: unknown }>(req, MAX_BODY_BYTES)
  if (!parsed.ok) return textResponse(parsed.res.status, 'Invalid request.')
  const { action, content, tone } = parsed.data

  if (!isReportAIAction(action)) return textResponse(400, 'Invalid action.')
  if (typeof content !== 'string' || !content.trim()) return textResponse(400, 'No content provided')
  if (tone !== undefined && !isReportAITone(tone)) return textResponse(400, 'Invalid tone.')

  // Platform-key request limits (per user per minute / per day, and global per day).
  // Dollar-based limits require usage tracking (gateway Phase 2).
  const perMin = envInt('AI_RATE_LIMIT_PER_MIN', 10)
  const perDay = envInt('AI_RATE_LIMIT_PER_DAY', 100)
  const globalDay = envInt('AI_GLOBAL_DAILY_LIMIT', 2000)
  const checks = [
    { key: `ai:platform:user:${user.uid}:min`, limit: perMin, windowSec: 60 },
    { key: `ai:platform:user:${user.uid}:day`, limit: perDay, windowSec: 86_400 },
    { key: 'ai:platform:global:day', limit: globalDay, windowSec: 86_400 },
  ]
  for (const c of checks) {
    if (c.limit === 0) continue // 0 disables a limit
    const r = await rateLimit(c.key, c.limit, c.windowSec)
    if (!r.allowed) {
      return textResponse(429, 'AI usage limit reached. Please try again later.', {
        'Retry-After': String(retryAfterSeconds(r)),
      })
    }
  }

  const { prompt, model } = buildReportPrompt(action, content.slice(0, MAX_AI_CONTENT_CHARS), tone as never)

  // Cancel upstream when the client disconnects, and bound total upstream time.
  const signal = AbortSignal.any([req.signal, AbortSignal.timeout(UPSTREAM_TIMEOUT_MS)])
  const client = new Anthropic({ apiKey: process.env.ANTHROPIC_API_KEY })
  const stream = client.messages.stream(
    { model, max_tokens: 1500, messages: [{ role: 'user', content: prompt }] },
    { signal },
  )
  const iterator = stream[Symbol.asyncIterator]()

  async function nextText(): Promise<string | null> {
    while (true) {
      const r = await iterator.next()
      if (r.done) return null
      const chunk = r.value
      if (chunk.type === 'content_block_delta' && chunk.delta.type === 'text_delta') return chunk.delta.text
    }
  }

  // Pull the first chunk before committing to a 200 so provider failures get a real HTTP status.
  let first: string | null
  try {
    first = await nextText()
  } catch (err) {
    stream.abort()
    return mapProviderError(err)
  }
  if (first === null) return textResponse(502, 'AI returned an empty response. Please try again.')

  const encoder = new TextEncoder()
  const readable = new ReadableStream<Uint8Array>({
    start(controller) {
      controller.enqueue(encoder.encode(first!))
    },
    async pull(controller) {
      try {
        const text = await nextText()
        if (text === null) controller.close()
        else controller.enqueue(encoder.encode(text))
      } catch (err) {
        // Surface as a stream error (client read() rejects) instead of a silently truncated "success".
        console.error('[reports/ai] stream error:', describeError(err))
        controller.error(err)
      }
    },
    cancel() {
      stream.abort()
    },
  })

  return new Response(readable, {
    headers: {
      'Content-Type': 'text/plain; charset=utf-8',
      'Cache-Control': 'no-store',
      'X-Content-Type-Options': 'nosniff',
    },
  })
}
