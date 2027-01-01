import { defineConfig } from 'vitest/config'
import path from 'node:path'

export default defineConfig({
  resolve: { alias: { '@': path.resolve(__dirname, 'src') } },
  test: {
    environment: 'node',
    include: ['tests/unit/**/*.test.ts', 'tests/integration/**/*.test.ts'],
    env: { NEXTAUTH_SECRET: 'test-secret-not-for-production' },
    coverage: { provider: 'v8', include: ['src/lib/security/**', 'src/lib/report-ai-prompts.ts', 'src/app/api/**'] },
  },
})
