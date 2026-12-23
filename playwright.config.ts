import { defineConfig } from '@playwright/test'

const webkit = process.env.PW_CHANNEL === 'webkit'

export default defineConfig({
  testDir: 'tests/e2e',
  workers: 1,
  timeout: 90000,
  expect: { timeout: 15000 },
  use: {
    baseURL: 'http://127.0.0.1:5173',
    browserName: webkit ? 'webkit' : 'chromium',
    channel: webkit ? undefined : (process.env.PW_CHANNEL ?? 'chrome'),
    launchOptions: webkit
      ? { executablePath: process.env.PW_WEBKIT_EXECUTABLE_PATH }
      : { args: ['--enable-gpu'] },
    screenshot: 'only-on-failure',
  },
  webServer: {
    command: 'pnpm dev --host 127.0.0.1 --strictPort',
    url: 'http://127.0.0.1:5173',
    reuseExistingServer: true,
  },
})
