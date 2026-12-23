import { expect, test, type Locator, type Page } from '@playwright/test'
import { stubForecast, enableMockWeather } from '../bench/mockWeather'

const button = (page: Page, name: string | RegExp) => page.getByRole('button', { name })
const timeout = 20_000

async function openMap(page: Page) {
  await stubForecast(page)
  await page.goto('/')
  const canvas = page.locator('canvas').first()
  await expect(canvas).toHaveAttribute('data-backend', /webgpu|webgl/i, { timeout: 60_000 })
  await expect(canvas).toHaveAttribute('data-tiles', /^[1-9]/, { timeout })
  await expect(button(page, '設定')).toBeVisible({ timeout })
  await enableMockWeather(page)
  return canvas
}

async function checkLayout(page: Page, selectors: string[]) {
  const viewport = page.viewportSize()!
  const rects = []
  for (const selector of selectors) {
    const rect = await page.locator(selector).boundingBox()
    expect(rect, selector).not.toBeNull()
    if (!rect) throw new Error(selector)
    expect(rect.x, selector).toBeGreaterThanOrEqual(0)
    expect(rect.y, selector).toBeGreaterThanOrEqual(0)
    expect(rect.x + rect.width, selector).toBeLessThanOrEqual(viewport.width)
    expect(rect.y + rect.height, selector).toBeLessThanOrEqual(viewport.height)
    for (const other of rects) {
      const apart =
        rect.x >= other.x + other.width ||
        rect.y >= other.y + other.height ||
        other.x >= rect.x + rect.width ||
        other.y >= rect.y + rect.height
      expect(apart, `${selector} overlaps ${other.selector}`).toBe(true)
    }
    rects.push({ ...rect, selector })
  }
}

async function pose(canvas: Locator) {
  return canvas.evaluate(({ dataset }) => ({
    x: Number(dataset.x),
    z: Number(dataset.z),
    altitude: Number(dataset.altitude),
    heading: Number(dataset.heading),
  }))
}

async function settled(canvas: Locator) {
  await expect(canvas).toHaveAttribute('data-moving', 'false', { timeout })
  expect(Number(await canvas.getAttribute('data-clearance'))).toBeGreaterThan(1.69)
}

test.describe('PC', () => {
  test.use({ viewport: { width: 1024, height: 720 } })

  test('移動・回転・ズーム・地点移動・北向き・カメラリセット', async ({ page }) => {
    const canvas = await openMap(page)
    await checkLayout(page, ['.peak-heading', '.map-tools', '.control-dock', '.source'])
    await settled(canvas)
    const start = await pose(canvas)
    await page.mouse.move(512, 360)
    await page.mouse.down()
    await page.mouse.move(552, 385, { steps: 5 })
    await page.mouse.up()
    await expect
      .poll(async () => Math.abs((await pose(canvas)).x - start.x), { timeout })
      .toBeGreaterThan(5)
    await settled(canvas)
    await page.mouse.down({ button: 'right' })
    await page.mouse.move(492, 365, { steps: 5 })
    await page.mouse.up({ button: 'right' })
    await expect
      .poll(async () => Math.abs((await pose(canvas)).heading - start.heading), { timeout })
      .toBeGreaterThan(10)
    await settled(canvas)
    const beforeZoom = await pose(canvas)
    await page.mouse.wheel(0, -250)
    await expect
      .poll(async () => (await pose(canvas)).altitude, { timeout })
      .toBeLessThan(beforeZoom.altitude - 10)
    await settled(canvas)

    await button(page, 'カメラをリセット').click()
    await expect
      .poll(async () => Math.abs((await pose(canvas)).heading - start.heading), { timeout })
      .toBeLessThan(1)
    await settled(canvas)
    const beforeFlight = await pose(canvas)
    await page.mouse.dblclick(512, 420)
    await expect
      .poll(async () => Math.abs((await pose(canvas)).altitude - beforeFlight.altitude), { timeout })
      .toBeGreaterThan(10)
    await settled(canvas)
    await button(page, '北を向く').click()
    await expect
      .poll(
        async () => {
          const { heading } = await pose(canvas)
          return Math.min(heading, 360 - heading)
        },
        { timeout },
      )
      .toBeLessThan(0.5)
    await settled(canvas)
  })

  test('キーボード・再生・描画設定・開発者モード', async ({ page }) => {
    const canvas = await openMap(page)
    const timeline = page.getByRole('slider', { name: 'シミュレーション時刻' })
    await timeline.press('Home')
    await expect(timeline).toHaveValue('0')
    await timeline.press('ArrowRight')
    await expect(timeline).toHaveValue('1')
    await expect(page.locator('.scrub-time')).toHaveText('00:01')
    await button(page, '時刻を再生').click()
    await expect.poll(async () => Number(await timeline.inputValue()), { timeout }).toBeGreaterThan(2)
    await button(page, '一時停止').click()
    await button(page, '日の出').click()
    await expect(timeline).toHaveAttribute('aria-valuetext', /0[4-7]:\d\d JST/)
    await button(page, '設定').click()
    await checkLayout(page, ['.settings-panel', '.control-dock', '.map-tools'])
    await page.getByLabel('日付').fill('2026-07-12')
    await expect(page.locator('time')).toContainText('2026.07.12')
    await page.getByLabel('時刻（JST）').fill('16:55')
    await expect(timeline).toHaveValue('1015')
    await page.getByRole('slider', { name: '雲底高度' }).press('End')
    await expect(page.getByRole('slider', { name: '雲頂高度' })).toHaveValue('6100')
    await button(page, /^低$/).click()
    await expect(page.getByRole('switch', { name: '雲の影' })).toBeDisabled()
    await button(page, /^標準$/).click()
    const labels = page.getByRole('switch', { name: '山頂ラベル' })
    await labels.click()
    await expect(labels).toBeChecked()
    await expect(page.locator('.summits span:visible').first()).toBeVisible()
    await button(page, '開発者モード').click()
    await expect(page.locator('.metrics')).toContainText((await canvas.getAttribute('data-backend'))!, {
      timeout,
    })
    await page.getByRole('switch', { name: 'ワイヤーフレーム' }).click()
    for (const mode of ['深度', '雲密度', '通常']) {
      await button(page, mode).click()
      await expect(button(page, mode)).toHaveAttribute('aria-pressed', 'true')
    }
    await page.keyboard.press('Escape')
    await expect(page.locator('.settings-panel')).toHaveCount(0)
  })
})

test.describe('スマートフォン', () => {
  test.use({ viewport: { width: 390, height: 844 }, hasTouch: true })

  test('タップ・視点切り替え・タッチジェスチャー・画面回転', async ({ page, browserName }) => {
    const canvas = await openMap(page)
    const initial = await pose(canvas)
    await checkLayout(page, ['.peak-heading', '.map-tools', '.control-dock', '.source'])
    await button(page, '天候プリセット').tap()
    await checkLayout(page, ['#weather', '.control-dock'])
    await page.locator('#weather').getByRole('button', { name: '山霧' }).tap()
    await expect(button(page, '天候プリセット 山霧')).toBeVisible()
    await button(page, '視点プリセット').tap()
    await page.locator('#view').getByRole('button', { name: '槍ヶ岳山頂' }).tap()
    await expect
      .poll(
        async () => {
          const { x, z } = await pose(canvas)
          return Math.hypot(x, z)
        },
        { timeout },
      )
      .toBeLessThan(25)
    await settled(canvas)
    expect(Number(await canvas.getAttribute('data-clearance'))).toBeCloseTo(1.7, 1)
    await button(page, 'カメラをリセット').tap()
    await expect
      .poll(
        async () => {
          const { x, z } = await pose(canvas)
          return Math.hypot(x - initial.x, z - initial.z)
        },
        { timeout },
      )
      .toBeLessThan(5)
    await settled(canvas)
    if (browserName === 'chromium') {
      // Playwright's touchscreen.tap only sends one contact. Exercise real pointer
      // capture and two simultaneous touch points through Chromium's input layer.
      const cdp = await page.context().newCDPSession(page)
      const start = await pose(canvas)
      const touches = (type: 'touchStart' | 'touchMove' | 'touchEnd', ...points: [number, number][]) =>
        cdp.send('Input.dispatchTouchEvent', {
          type,
          touchPoints: points.map(([x, y], id) => ({ x, y, id })),
        })
      await touches('touchStart', [160, 400])
      await touches('touchMove', [210, 400])
      await touches('touchEnd')
      await expect
        .poll(async () => Math.abs((await pose(canvas)).z - start.z), { timeout })
        .toBeGreaterThan(5)
      await settled(canvas)
      await touches('touchStart', [120, 420], [260, 420])
      await touches('touchMove', [80, 390], [300, 470])
      await touches('touchEnd')
      await expect
        .poll(async () => Math.abs((await pose(canvas)).heading - start.heading), { timeout })
        .toBeGreaterThan(5)
      await settled(canvas)
      expect(Math.abs((await pose(canvas)).altitude - start.altitude)).toBeGreaterThan(5)
      await cdp.detach()
    }
    for (const [width, height] of [
      [320, 568],
      [844, 390],
    ]) {
      await page.setViewportSize({ width, height })
      await checkLayout(page, ['.peak-heading', '.map-tools', '.control-dock', '.source'])
      await button(page, '設定').tap()
      await checkLayout(page, ['.peak-heading', '.settings-panel'])
      await button(page, '閉じる').tap()
    }
  })
})
