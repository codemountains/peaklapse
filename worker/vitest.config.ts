import { cloudflareTest } from '@cloudflare/vitest-plugin'
import { defineConfig } from 'vitest/config'

export default defineConfig({
  plugins: [cloudflareTest({ config: true, main: './worker/index.ts' })],
  test: { include: ['worker/**/*.test.ts'] },
})
