/** Redacts credential-looking substrings before anything is logged. */
const PATTERNS: RegExp[] = [
  /sk-[A-Za-z0-9_-]{16,}/g,          // OpenAI / Anthropic style keys
  /AIza[0-9A-Za-z_-]{20,}/g,          // Google API keys
  /xai-[A-Za-z0-9]{16,}/g,            // xAI keys
  /Bearer\s+[A-Za-z0-9._~+/=-]{8,}/gi,
  /-----BEGIN [A-Z ]*PRIVATE KEY-----[\s\S]*?-----END [A-Z ]*PRIVATE KEY-----/g,
]

export function redact(text: string): string {
  return PATTERNS.reduce((acc, re) => acc.replace(re, '[REDACTED]'), text)
}

/** Safe one-line description of an unknown error for logs (no stack, no bodies). */
export function describeError(err: unknown): string {
  const e = err as { name?: string; status?: number; code?: string; message?: string }
  const parts = [e?.name ?? 'Error']
  if (e?.status) parts.push(`status=${e.status}`)
  if (e?.code) parts.push(`code=${e.code}`)
  if (e?.message) parts.push(redact(String(e.message)).slice(0, 200))
  return parts.join(' ')
}
