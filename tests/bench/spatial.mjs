// pnpm build && node tests/bench/spatial.mjs
import assert from 'node:assert/strict'
import { mkdir, writeFile } from 'node:fs/promises'
import { cpus, platform, release } from 'node:os'
import { chromium } from '@playwright/test'
import { preview } from 'vite'
import { cases, grid } from '../fixtures/spatial.mjs'

const dir = 'output/playwright'
const viewport = { width: 1280, height: 800 }

async function memory(page, session, changes) {
  // Let the frame meter publish fresh counters after each sequence.
  await page.waitForTimeout(1200)
  const metrics = await page
    .locator('.metrics > div')
    .evaluateAll((rows) =>
      Object.fromEntries(
        rows.map((row) => [row.firstElementChild.textContent, row.lastElementChild.textContent]),
      ),
    )
  await session.send('HeapProfiler.collectGarbage')
  const heap = await session.send('Runtime.getHeapUsage')
  const sample = {
    changes,
    backend: metrics['バックエンド'],
    cloudResolution: metrics['雲の描画解像度'],
    tiles: Number(metrics['読み込み済み地形タイル']),
    textures: Number(metrics['テクスチャ']),
    gpuMiB: parseFloat(metrics['GPU メモリ（推定）']),
    jsHeapBytes: heap.usedSize,
    backingStorageBytes: heap.backingStorageSize,
  }
  assert.ok(sample.tiles > 0 && sample.textures > 0 && sample.gpuMiB > 0 && sample.jsHeapBytes > 0)
  if (process.env.REQUIRE_WEBGPU) assert.equal(sample.backend, 'WebGPU')
  console.log(sample)
  return sample
}

await mkdir(dir + '/tmp', { recursive: true })
const server = await preview({ preview: { host: '127.0.0.1', port: 0, open: false } })
let browser
try {
  browser = await chromium.launch({
    channel: process.env.PW_CHANNEL ?? 'chrome',
    args: ['--enable-gpu'],
  })
  const page = await browser.newPage({ viewport, deviceScaleFactor: 1, reducedMotion: 'reduce' })
  const session = await page.context().newCDPSession(page)
  const errors = []
  page.on('pageerror', (error) => errors.push(error.message))
  page.on('console', (m) => {
    if (m.type() === 'error' || /validation error|shader error|failed to compile|TSL:/i.test(m.text()))
      errors.push(m.text())
  })
  await page.addInitScript(
    (ms) => {
      Date.now = () => ms
    },
    Date.parse(grid[0].hourly.time[0] + 'Z'),
  )
  const requests = []
  await page.route('https://api.open-meteo.com/v1/forecast*', (route) => {
    const params = new URL(route.request().url()).searchParams
    requests.push({ model: params.get('models'), locations: params.get('latitude').split(',').length })
    return route.fulfill({ json: grid, headers: { 'access-control-allow-origin': '*' } })
  })
  await page.goto(server.resolvedUrls.local[0])
  const button = (name) => page.getByRole('button', { name, exact: true })
  const slider = page.getByRole('slider', { name: '予報対象時刻' })
  // Let the initial high-quality terrain finish before selecting medium.
  // Otherwise the retained tile cache depends on the timing of the click.
  await page.waitForFunction(() => document.querySelector('canvas')?.dataset.pending === '0')
  await page.waitForTimeout(500)
  await button('設定').click()
  await button('標準').click()
  assert.equal(await button('標準').getAttribute('aria-pressed'), 'true')
  await button('閉じる').click()
  await page.mouse.move(0, 0)
  await page.waitForFunction(() => {
    const canvas = document.querySelector('canvas')
    return canvas?.dataset.pending === '0' && canvas.dataset.moving === 'false'
  })
  for (const [name, index] of Object.entries(cases)) {
    await slider.fill(String(index))
    await slider.blur()
    await page.waitForTimeout(600)
    assert.equal(await page.getByRole('alert').count(), 0, name)
    await page.screenshot({ path: dir + '/tmp/spatial-' + name + '.png' })
  }
  await slider.fill(String(cases.west))
  await button('設定').click()
  await button('開発者モード').click()
  await page.locator('.metrics').waitFor()
  // Walk through both fronts, all-clear and missing data. Return to the same
  // input after each cycle, with a frame between each 5-minute increment.
  const steps = (cases.missing - cases.west) * 12 + 1
  const cycle = async () => {
    for (let i = 1; i <= steps; i++) {
      await slider.fill(String(cases.west + (i % steps) / 12))
      await page.evaluate(() => new Promise(requestAnimationFrame))
    }
    assert.equal(Number(await slider.inputValue()), cases.west)
  }
  await cycle()
  const samples = [await memory(page, session, 0)]
  for (let batch = 1; batch <= 3; batch++) {
    for (let j = 0; j < 3; j++) await cycle()
    samples.push(await memory(page, session, batch * 3 * steps))
  }
  assert.deepEqual(errors, [])
  assert.deepEqual(requests, [{ model: 'jma_msm', locations: grid.length }])
  const report = {
    browser: browser.version(),
    host: [platform(), release(), cpus()[0].model],
    viewport,
    quality: 'medium',
    fixture: 'tests/fixtures/spatial.mjs',
    cases,
    requests,
    note: '初期視点を固定。5分ずつ進めて先頭に戻す操作を1周準備した後、3周ごとに開発者表示とGC後のヒープを記録。',
    samples,
  }
  await writeFile(dir + '/spatial-performance.json', JSON.stringify(report, null, 2) + '\n')
  assert.ok(
    samples.every((s) => s.textures === samples[0].textures),
    'Texture count changed',
  )
} finally {
  await browser?.close()
  await server.close()
}
