import { defineConfig, devices } from '@playwright/test'

const PORT = 3100
const env = {
  NEXTAUTH_URL: `http://localhost:${PORT}`,
  NEXTAUTH_SECRET: 'e2e-secret-not-for-production',
  // Dummy values: the smoke tests never reach Firebase / Google / Resend.
  GOOGLE_CLIENT_ID: 'e2e', GOOGLE_CLIENT_SECRET: 'e2e',
  FIREBASE_PROJECT_ID: 'demo-brandfox', FIREBASE_CLIENT_EMAIL: 'e2e@demo-brandfox.iam.gserviceaccount.com',
}

export default defineConfig({
  testDir: 'tests/e2e',
  timeout: 60_000,
  retries: process.env.CI ? 1 : 0,
  reporter: process.env.CI ? [['github'], ['html', { open: 'never' }]] : 'list',
  use: { baseURL: `http://localhost:${PORT}`, trace: 'retain-on-failure' },
  projects: [{ name: 'chromium', use: { ...devices['Desktop Chrome'] } }],
  webServer: {
    // CI tests the production build; locally the dev server is fine.
    command: process.env.CI ? `npm run build && npx next start -p ${PORT}` : `npx next dev -p ${PORT}`,
    url: `http://localhost:${PORT}`,
    reuseExistingServer: !process.env.CI,
    timeout: 300_000,
    env,
  },
})
