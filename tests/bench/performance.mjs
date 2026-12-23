// pnpm build && node tests/bench/performance.mjs
import { chromium } from '@playwright/test'
import { preview } from 'vite'
import { mkdir, writeFile } from 'node:fs/promises'
import { cpus, platform, release } from 'node:os'
import assert from 'node:assert/strict'
import { stubForecast, enableMockWeather } from './mockWeather.ts'

const dir = 'output/playwright'
await mkdir(dir, { recursive: true })
const server = await preview({ preview: { host: '127.0.0.1', port: 0, open: false } })
const url = server.resolvedUrls.local[0]
const results = []
let browser
try {
  browser = await chromium.launch({
    channel: process.env.PW_CHANNEL ?? 'chrome',
    args: ['--enable-gpu'],
  })
  for (const scenario of ['high', 'medium', 'low', 'webgl2', 'mobile']) {
    const mobile = scenario === 'mobile'
    const viewport = mobile ? { width: 393, height: 852 } : { width: 1280, height: 800 }
    const page = await browser.newPage({
      viewport,
      deviceScaleFactor: mobile ? 2 : 1,
      isMobile: mobile,
      hasTouch: mobile,
    })
    const errors = []
    page.on('pageerror', (e) => errors.push(e.message))
    page.on('console', (m) => {
      if (m.type() === 'error' || /validation error|shader error|failed to compile/i.test(m.text()))
        errors.push(m.text())
    })
    page.on('response', (r) => {
      if (r.status() >= 400) errors.push([r.status(), r.url()])
    })
    await page.addInitScript(() => performance.setResourceTimingBufferSize(3000))
    await stubForecast(page)
    await page.goto(url + (scenario === 'webgl2' ? '?backend=webgl2' : ''))
    const button = (name) => page.getByRole('button', { name, exact: true })
    await button('設定').waitFor({ timeout: 30000 })
    const interactive = await page.evaluate(() => performance.now())
    await page.waitForFunction(() => document.querySelector('canvas')?.dataset.pending === '0')
    const initial = await page.evaluate(() => {
      const entries = performance.getEntriesByType('resource').filter((e) => e.name.includes('/assets/'))
      return {
        readyMs: performance.now(),
        requests: entries.length,
        bytes: entries.reduce((n, e) => n + e.encodedBodySize, 0),
      }
    })
    await enableMockWeather(page)
    await button('設定').click()
    if (scenario === 'medium' || scenario === 'low')
      await button(scenario === 'medium' ? '標準' : '低').click()
    await button('開発者モード').click()
    await page.waitForTimeout(1400)
    const metrics = async () =>
      page
        .locator('.metrics > div')
        .evaluateAll((rows) =>
          Object.fromEntries(
            rows.map((row) => [row.firstElementChild.textContent, row.lastElementChild.textContent]),
          ),
        )
    const samples = []
    for (let i = 0; i < 8; i++) {
      samples.push(await metrics())
      await page.waitForTimeout(550)
    }
    const last = samples.at(-1)
    if (scenario === 'webgl2') assert.equal(last['バックエンド'], 'WebGL2')
    else if (process.env.REQUIRE_WEBGPU) assert.equal(last['バックエンド'], 'WebGPU')
    const median = (key) => {
      const values = samples
        .map((s) => parseFloat(s[key].replaceAll(',', '')))
        .filter(Number.isFinite)
        .sort((a, b) => a - b)
      return values.length
        ? (values[Math.floor((values.length - 1) / 2)] + values[Math.floor(values.length / 2)]) / 2
        : null
    }
    const result = {
      scenario,
      viewport,
      interactive,
      ...initial,
      backend: last['バックエンド'],
      fps: median('FPS'),
      frameMs: median('フレーム時間'),
      cpuMs: median('CPU 時間'),
      gpuMs: median('GPU 時間'),
      estimatedMiB: median('GPU メモリ（推定）'),
      tiles: median('読み込み済み地形タイル'),
      last,
      samples,
      errors,
    }
    console.log({ ...result, last: undefined, samples: undefined })
    if (scenario === 'high' || scenario === 'webgl2')
      await page.screenshot({ path: dir + '/metrics-' + scenario + '.png' })
    results.push(result)
    assert.deepEqual(errors, [])
    await page.close()
  }
  await writeFile(
    dir + '/performance.json',
    JSON.stringify(
      {
        browser: browser.version(),
        host: [platform(), release(), cpus()[0].model],
        results,
      },
      null,
      2,
    ) + '\n',
  )
} finally {
  await browser?.close()
  await server.close()
}
