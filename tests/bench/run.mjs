// Start pnpm dev first. The benchmark is a Vite development entry only.
import { chromium } from '@playwright/test'

const browser = await chromium.launch({
  channel: process.env.PW_CHANNEL ?? 'chrome',
  args: ['--enable-gpu'],
})
try {
  const page = await browser.newPage()
  const errors = []
  page.on('console', (message) => {
    if (message.type() === 'error' || /validation error|failed to compile/i.test(message.text()))
      errors.push(message.text())
  })
  page.on('pageerror', (error) => errors.push(error.stack))
  const path = '/tests/bench/index.html' + (process.argv.includes('--webgl') ? '?webgl' : '')
  await page.goto(new URL(path, process.env.PEAKLAPSE_URL ?? 'http://127.0.0.1:5173').href)
  const result = page.locator('#result[data-ready]')
  await result.waitFor({ timeout: 90000 })
  const output = await result.textContent()
  if (errors.length) throw new Error(errors.join('\n'))
  console.log(JSON.stringify({ browser: browser.version(), ...JSON.parse(output) }, null, 2))
} finally {
  await browser.close()
}
