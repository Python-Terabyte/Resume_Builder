import { defineConfig } from 'vitest/config'
import path from 'node:path'

export default defineConfig({
  resolve: { alias: { '@': path.resolve(__dirname, 'src') } },
  test: {
    environment: 'node',
    include: ['tests/emulator/**/*.test.ts'],
    env: { NEXTAUTH_SECRET: 'test-secret-not-for-production' },
  },
})
