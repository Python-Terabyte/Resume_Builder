import { describe, expect, it } from 'vitest'
import { escapeHtml, normalizeEmail, validateNewPassword } from '@/lib/security/validation'
import { redact } from '@/lib/security/redact'

describe('validation', () => {
  it('normalizes and validates emails', () => {
    expect(normalizeEmail('  Foo@Example.COM ')).toBe('foo@example.com')
    for (const bad of ['', 'nope', 'a@b', 'a b@c.com', '<x>@y.com', 5, null, undefined, 'a@'.padEnd(300, 'a') + '.com']) {
      expect(normalizeEmail(bad)).toBeNull()
    }
  })
  it('enforces password policy', () => {
    expect(validateNewPassword('1234567')).toMatch(/at least 8/)
    expect(validateNewPassword('12345678')).toBeNull()
    expect(validateNewPassword('x'.repeat(129))).toMatch(/at most/)
    expect(validateNewPassword(undefined)).toBeTruthy()
  })
  it('escapes html', () => {
    expect(escapeHtml(`<script>"a" & 'b'</script>`)).toBe('&lt;script&gt;&quot;a&quot; &amp; &#39;b&#39;&lt;/script&gt;')
  })
  it('redacts credential-looking strings', () => {
    const out = redact('key sk-ant-api03-abcdefghijklmnopqrstuv and Bearer abcdefghijkl12345 and AIzaSyA1234567890123456789012')
    expect(out).not.toMatch(/sk-ant|abcdefghijkl12345|AIzaSy/)
    expect(out).toContain('[REDACTED]')
  })
})
