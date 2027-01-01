import { describe, expect, it } from 'vitest'
import { generateOtp, generateToken, hmacHex, safeEqual, sha256Hex } from '@/lib/security/crypto'

describe('crypto helpers', () => {
  it('generateOtp always yields 6 digits without leading zero', () => {
    for (let i = 0; i < 2000; i++) expect(generateOtp()).toMatch(/^[1-9]\d{5}$/)
  })
  it('generateOtp is not trivially constant', () => {
    expect(new Set(Array.from({ length: 200 }, () => generateOtp())).size).toBeGreaterThan(150)
  })
  it('generateToken is url-safe, long and unique', () => {
    const a = generateToken(), b = generateToken()
    expect(a).toMatch(/^[A-Za-z0-9_-]{43}$/)
    expect(a).not.toBe(b)
  })
  it('hmacHex is deterministic and domain separated', () => {
    expect(hmacHex('a', 'x')).toBe(hmacHex('a', 'x'))
    expect(hmacHex('a', 'x')).not.toBe(hmacHex('b', 'x'))
    expect(hmacHex('a', 'x')).not.toBe(sha256Hex('x'))
  })
  it('hmacHex requires NEXTAUTH_SECRET', () => {
    const prev = process.env.NEXTAUTH_SECRET
    delete process.env.NEXTAUTH_SECRET
    expect(() => hmacHex('a', 'x')).toThrow()
    process.env.NEXTAUTH_SECRET = prev
  })
  it('safeEqual compares correctly', () => {
    expect(safeEqual('abc', 'abc')).toBe(true)
    expect(safeEqual('abc', 'abd')).toBe(false)
    expect(safeEqual('abc', 'abcd')).toBe(false)
  })
})
