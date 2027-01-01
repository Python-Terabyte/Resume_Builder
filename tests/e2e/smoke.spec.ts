import { expect, test } from '@playwright/test'

test('landing page renders for signed-out visitors', async ({ page }) => {
  await page.goto('/')
  await expect(page).toHaveTitle(/BrandFox/i)
})

test('security headers are present', async ({ request }) => {
  const res = await request.get('/')
  const h = res.headers()
  expect(h['x-content-type-options']).toBe('nosniff')
  expect(h['x-frame-options']).toBe('SAMEORIGIN')
  expect(h['referrer-policy']).toBe('strict-origin-when-cross-origin')
  expect(h['content-security-policy']).toContain("frame-ancestors 'self'")
})

test('AI endpoint rejects unauthenticated requests', async ({ request }) => {
  const res = await request.post('/api/reports/ai', { data: { action: 'toc', content: 'x' } })
  expect(res.status()).toBe(401)
})

test('document/resume/report APIs reject unauthenticated requests', async ({ request }) => {
  for (const path of ['/api/resumes', '/api/reports']) {
    expect((await request.get(path)).status(), path).toBe(401)
  }
})

test('login page shows the sign-in form and the verification banner', async ({ page }) => {
  await page.goto('/login?verified=1')
  await expect(page.getByText('Email verified. You can now sign in.')).toBeVisible()
  await expect(page.getByLabel('Password').first()).toBeVisible()
})

test('password reset endpoints require valid input', async ({ request }) => {
  expect((await request.post('/api/auth/forgot-password', { data: { email: 'not-an-email' } })).status()).toBe(400)
  expect((await request.post('/api/auth/reset-password', { data: { email: 'a@b.com', newPassword: 'longenough1' } })).status()).toBe(400)
})
