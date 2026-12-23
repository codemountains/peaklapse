// pnpm exec playwright install webkit
// node tests/bench/webkit.mjs
// Set PW_WEBKIT_EXECUTABLE_PATH to reuse a compatible Playwright WebKit build.
import assert from 'node:assert/strict'
import { mkdir, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { webkit } from '@playwright/test'
import { createServer } from 'vite'
import { stubForecast, enableMockWeather } from './mockWeather.ts'

const root = fileURLToPath(new URL('../../', import.meta.url))
const output = join(root, 'output/playwright/webkit')
const scenes = [
  { name: 'desktop', width: 1140, height: 760 },
  { name: 'mobile', width: 390, height: 844, mobile: true },
  { name: 'webgl2', width: 960, height: 640, forceWebGL: true },
]

async function verify(browser, url, scene) {
  const { name, width, height, mobile = false, forceWebGL = false } = scene
  const viewport = { width, height }
  const options = { viewport, isMobile: mobile, hasTouch: mobile, deviceScaleFactor: mobile ? 2 : 1 }
  const page = await browser.newPage(options)
  const errors = [],
    warnings = []
  const result = { name, ...options, errors, warnings }
  const button = (name) => page.getByRole('button', { name })
  const capture = (label) =>
    page.screenshot({ path: join(output, `${name}-${label}.png`), animations: 'disabled' })
  // Exclude the menu and timeline so a changed button alone cannot pass the check.
  const landscape = () =>
    page.screenshot({ clip: { x: 0, y: Math.round(height * 0.26), width, height: height / 2 } })

  page.setDefaultTimeout(60_000)
  page.on('pageerror', (error) => errors.push(error.message))
  page.on('console', (message) => {
    if (
      message.type() === 'error' ||
      /validation error|failed to compile|shader error/i.test(message.text())
    )
      errors.push(message.text())
    else if (message.type() === 'warning') warnings.push(message.text())
  })
  try {
    const target = new URL(url)
    if (forceWebGL) target.searchParams.set('backend', 'webgl2')
    await stubForecast(page)
    await page.goto(target.href)
    await enableMockWeather(page)
    await button('設定').click()
    await button('開発者モード').click()
    // Wait for two 500 ms reporting windows after enabling GPU timings.
    const since = await page.evaluate(() => performance.now())
    await page.waitForFunction((start) => {
      const canvas = document.querySelector('canvas')
      return (
        performance.now() - start > 1000 &&
        canvas?.dataset.pending === '0' &&
        canvas.dataset.moving === 'false' &&
        document.querySelector('.metrics dd')?.textContent === canvas.dataset.backend
      )
    }, since)
    result.canvas = await page.locator('canvas').evaluate(({ dataset, width, height }) => ({
      width,
      height,
      backend: dataset.backend,
      tiles: Number(dataset.tiles),
      pending: Number(dataset.pending),
    }))
    result.metrics = await page
      .locator('.metrics > div')
      .evaluateAll((rows) =>
        Object.fromEntries(
          rows.map((row) => [row.querySelector('dt').textContent, row.querySelector('dd').textContent]),
        ),
      )
    await capture('metrics')
    await button('閉じる').click()
    await capture('sunrise')
    const cloudy = await landscape()
    await button('天候プリセット').click()
    await page.locator('#weather').getByRole('button', { name: '快晴' }).click()
    await button('天候プリセット 快晴').waitFor()
    await page.evaluate(
      () => new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(done))),
    )
    await capture('clear')
    result.landscapeChanged = !cloudy.equals(await landscape())
    assert.ok(result.canvas.tiles > 0, '地形タイルが読み込まれていません')
    assert.ok(result.landscapeChanged, '雲海から快晴に変更しても中央の風景が変化していません')
    assert.equal(result.canvas.backend, forceWebGL ? 'WebGL2' : 'WebGPU')
  } catch (error) {
    errors.push(error.message)
    await capture('failed').catch(() => {})
  } finally {
    await page.close()
  }
  return result
}

await mkdir(output, { recursive: true })
const browser = await webkit.launch({
  headless: true,
  executablePath: process.env.PW_WEBKIT_EXECUTABLE_PATH,
})
const report = {
  browser: `Playwright WebKit ${browser.version()}`,
  platform: process.platform,
  arch: process.arch,
  capturedAt: new Date().toISOString(),
  note: 'ヘッドレス環境の表示確認。モバイルは画面寸法とタッチ操作のエミュレーションです。計測値は実機の性能を示しません。',
  scenes: [],
}
let server
try {
  let url = process.env.PEAKLAPSE_URL
  if (!url) {
    server = await createServer({
      root,
      cacheDir: 'node_modules/.vite-webkit',
      server: { host: '127.0.0.1', port: 5187, hmr: false },
    })
    await server.listen()
    url = server.resolvedUrls.local[0]
  }
  for (const scene of scenes) {
    const result = await verify(browser, url, scene)
    report.scenes.push(result)
    if (result.errors.length) process.exitCode = 1
  }
  const summary = JSON.stringify(report, null, 2)
  await writeFile(join(output, 'report.json'), summary + '\n')
  console.log(summary)
} finally {
  await browser.close()
  await server?.close()
}
