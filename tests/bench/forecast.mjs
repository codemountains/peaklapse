// pnpm build && node tests/bench/forecast.mjs
// Synthetic cases based on jma_msm.json. The browser never requests a live forecast.
import assert from 'node:assert/strict'
import { mkdir, writeFile } from 'node:fs/promises'
import { cpus, platform, release } from 'node:os'
import { chromium } from '@playwright/test'
import { preview } from 'vite'
import fixture from '../fixtures/phase2.json' with { type: 'json' }

const dir = 'output/playwright'
const viewport = { width: 1280, height: 800 }
const cases = { sea: 10, layers: 11, rain: 12, snow: 13, missing: 14, clear: 15 }
const qualities = { high: '高', medium: '標準', low: '低' }
const results = []

async function show(page, scenario) {
  const index = cases[scenario]
  const slider = page.getByRole('slider', { name: '予報対象時刻' })
  await slider.fill(String(index))
  await slider.blur()
  assert.equal(Number(await slider.inputValue()), index)
  await page.waitForFunction(() => {
    const canvas = document.querySelector('canvas')
    return canvas?.dataset.pending === '0' && canvas.dataset.moving === 'false'
  })
  // Wait for terrain morphing and the next presentation before capturing the case.
  await page.waitForTimeout(350)
  assert.equal(await page.getByRole('alert').count(), scenario === 'missing' ? 1 : 0, scenario)
}

async function measure(page, quality, scenario) {
  await show(page, scenario)
  // Discard the first two 500 ms windows after changing the input.
  await page.waitForTimeout(1200)
  const samples = []
  const rows = page.locator('.metrics > div')
  for (let i = 0; i < 5; i++) {
    if (i) await page.waitForTimeout(550)
    samples.push(
      await rows.evaluateAll((items) =>
        Object.fromEntries(
          items.map((item) => [item.firstElementChild.textContent, item.lastElementChild.textContent]),
        ),
      ),
    )
  }
  const median = (key) => {
    const values = samples
      .map((row) => parseFloat(row[key].replaceAll(',', '')))
      .filter(Number.isFinite)
      .sort((a, b) => a - b)
    const half = Math.floor(values.length / 2)
    if (!values.length) return null
    return values.length % 2 ? values[half] : (values[half - 1] + values[half]) / 2
  }
  const result = {
    quality,
    scenario,
    backend: samples.at(-1)['バックエンド'],
    fps: median('FPS'),
    frameMs: median('フレーム時間'),
    cpuMs: median('CPU 時間'),
    gpuMs: median('GPU 時間'),
    raySteps: median('レイマーチ回数'),
    cloudResolution: samples.at(-1)['雲の描画解像度'],
  }
  assert.ok(result.fps > 0 && result.frameMs > 0)
  if (process.env.REQUIRE_WEBGPU) assert.equal(result.backend, 'WebGPU')
  console.log(result)
  results.push({ ...result, samples })
}

await mkdir(dir + '/tmp', { recursive: true })
const server = await preview({ preview: { host: '127.0.0.1', port: 0, open: false } })
let browser
try {
  browser = await chromium.launch({
    channel: process.env.PW_CHANNEL ?? 'chrome',
    args: ['--enable-gpu'],
  })
  for (const [quality, label] of Object.entries(qualities)) {
    const page = await browser.newPage({ viewport, deviceScaleFactor: 1, reducedMotion: 'reduce' })
    const errors = []
    page.on('pageerror', (e) => errors.push(e.message))
    page.on('console', (m) => {
      if (m.type() === 'error' || /validation error|shader error|failed to compile|TSL:/i.test(m.text()))
        errors.push(m.text())
    })
    // Keep performance.now() and requestAnimationFrame on the real clock.
    // Only the API's rolling forecast window needs a fixed wall time.
    await page.addInitScript(
      (ms) => {
        Date.now = () => ms
      },
      Date.parse(fixture.hourly.time[0] + 'Z'),
    )
    await page.route('https://api.open-meteo.com/v1/forecast*', (route) =>
      route.fulfill({ json: fixture, headers: { 'access-control-allow-origin': '*' } }),
    )
    await page.goto(server.resolvedUrls.local[0])
    const button = (name) => page.getByRole('button', { name, exact: true })
    await button('設定').click()
    await button(label).click()
    assert.equal(await button(label).getAttribute('aria-pressed'), 'true')
    await button('開発者モード').click()
    await page.locator('.metrics').waitFor()
    await show(page, 'layers')
    // Let the automatic cloud-resolution limiter respond before collecting samples.
    await page.waitForTimeout(6500)
    for (const scenario of ['layers', 'rain', 'snow']) await measure(page, quality, scenario)
    if (quality === 'high') {
      await button('閉じる').click()
      await page.mouse.move(0, 0)
      for (const scenario of Object.keys(cases)) {
        await show(page, scenario)
        await page.screenshot({ path: dir + '/tmp/forecast-' + scenario + '.png' })
      }
    }
    assert.deepEqual(errors, [])
    await page.close()
  }
  const report = {
    browser: browser.version(),
    host: [platform(), release(), cpus()[0].model],
    viewport,
    fixture: 'tests/fixtures/phase2.json',
    note: 'JMA MSM の保存応答を加工した架空の天候。初期視点と予報時刻を固定し、雲の自動解像度調整を有効にして開発者表示から5回取得した中央値。',
    cases,
    results,
  }
  await writeFile(dir + '/forecast-performance.json', JSON.stringify(report, null, 2) + '\n')
} finally {
  await browser?.close()
  await server.close()
}
