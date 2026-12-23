import { expect, test, type Page } from '@playwright/test'
import fixture from '../fixtures/phase2.json' with { type: 'json' }

// At 08:00 JST only the 24 surrounding columns change. The summit column
// and all other times (including 09:00) stay clear in both responses.
function region(cloudy: boolean) {
  const points = [{ x: 0, z: 0 }]
  for (let z = -2; z <= 2; z++) {
    for (let x = -2; x <= 2; x++) if (x || z) points.push({ x, z })
  }
  return points.map(({ x, z }, location_id) => {
    const cell = structuredClone(fixture)
    cell.latitude -= z * 0.1
    cell.longitude += x * 0.125
    for (const pressure of [850, 800, 700, 600, 500] as const) {
      const values = cell.hourly[`cloud_cover_${pressure}hPa`]
      values.fill(0)
      if (cloudy && location_id !== 0) values[10] = 100
    }
    return { ...cell, location_id }
  })
}

// The density view isolates the cloud pass from lighting, terrain and rain.
// Sample the sky above the ridge, excluding the HUD and developer panel.
async function sky(page: Page) {
  const png = await page.screenshot({ clip: { x: 440, y: 90, width: 320, height: 140 } })
  return page.evaluate(async (encoded) => {
    const image = new Image()
    image.src = 'data:image/png;base64,' + encoded
    await image.decode()
    const canvas = document.createElement('canvas')
    canvas.width = 32
    canvas.height = 14
    const ctx = canvas.getContext('2d')!
    ctx.drawImage(image, 0, 0, 32, 14)
    return Array.from(ctx.getImageData(0, 0, 32, 14).data).filter((_, i) => i % 4 === 0)
  }, png.toString('base64'))
}

function difference(a: number[], b?: number[]) {
  return a.reduce((sum, n, i) => sum + Math.abs(n - (b?.[i] ?? 0)), 0) / a.length
}

test.use({ viewport: { width: 1200, height: 720 }, reducedMotion: 'reduce' })

for (const gl of [false, true]) {
  test(`${gl ? 'WebGL2' : 'WebGPU'} で周辺格子の雲を描画し、時刻と視点を戻すと復元する`, async ({
    page,
  }) => {
    const errors: string[] = []
    page.on('pageerror', (e) => errors.push(e.message))
    page.on('console', (m) => {
      if (m.type() === 'error' || /validation error|shader error|failed to compile|TSL:/i.test(m.text()))
        errors.push(m.text())
    })
    await page.clock.setFixedTime(new Date(fixture.hourly.time[0] + 'Z'))
    let requests = 0
    await page.route('https://api.open-meteo.com/v1/forecast*', (route) =>
      route.fulfill({ json: region(++requests > 1) }),
    )
    await page.goto(gl ? '/?backend=webgl2' : '/')
    const canvas = page.locator('canvas')
    const button = (name: string) => page.getByRole('button', { name, exact: true })
    const slider = page.getByRole('slider', { name: '予報対象時刻' })
    await expect(slider).toBeEnabled({ timeout: 30000 })
    await expect(canvas).toHaveAttribute(
      'data-backend',
      gl ? 'WebGL2' : process.env.REQUIRE_WEBGPU ? 'WebGPU' : /WebGPU|WebGL2/,
    )
    const density = async () => {
      await button('設定').click()
      // Low quality keeps the cloud render target at a fixed resolution.
      await button('低').click()
      await button('開発者モード').click()
      await button('雲密度').click()
      await expect(button('雲密度')).toHaveAttribute('aria-pressed', 'true')
      await expect(canvas).toHaveAttribute('data-pending', '0')
      await page.evaluate(
        () =>
          new Promise<void>((resolve) => {
            requestAnimationFrame(() => requestAnimationFrame(() => resolve()))
          }),
      )
    }
    await slider.fill('10')
    await density()
    await expect.poll(async () => difference(await sky(page))).toBeLessThan(1)
    await button('閉じる').click()

    await button('予報モデル JMA MSM').click()
    await button('最新の予報を取得').click()
    await expect(slider).toBeEnabled()
    await expect(slider).toHaveValue('10')
    await density()
    await expect.poll(async () => difference(await sky(page))).toBeGreaterThan(10)
    const cloudy = await sky(page)
    await slider.fill('11')
    await expect.poll(async () => difference(await sky(page))).toBeLessThan(1)
    await slider.fill('10')
    await expect.poll(async () => difference(await sky(page), cloudy)).toBeLessThan(1)
    await button('閉じる').click()

    const cameraX = async () => Number(await canvas.getAttribute('data-x'))
    const startX = await cameraX()
    await button('視点プリセット 北東上空').click()
    await page.getByRole('button', { name: /^槍ヶ岳山頂/ }).click()
    await expect.poll(cameraX).toBeLessThan(25)
    await button('カメラをリセット').click()
    await expect.poll(cameraX).toBeCloseTo(startX, 1)
    await expect(canvas).toHaveAttribute('data-moving', 'false')
    await density()
    await expect.poll(async () => difference(await sky(page), cloudy)).toBeLessThan(1)
    await expect(page.getByRole('alert')).toHaveCount(0)
    expect(requests).toBe(2)
    expect(errors).toEqual([])
  })
}

test('分布図で時刻・高度・地点を切り替え、最寄り格子の欠損と全域の欠損を見分ける', async ({ page }) => {
  const cells = region(true)
  // First lose only the summit column, then all columns.
  cells[0].hourly.cloud_cover_700hPa[11] = null
  for (const cell of cells) cell.hourly.cloud_cover_700hPa[12] = null
  const start = Date.parse(fixture.hourly.time[0] + 'Z')
  await page.clock.setFixedTime(new Date(start))
  await page.route('https://api.open-meteo.com/v1/forecast*', (route) => route.fulfill({ json: cells }))
  await page.setViewportSize({ width: 390, height: 844 })
  await page.goto('/')
  const slider = page.getByRole('slider', { name: '予報対象時刻' })
  const toggle = page.getByRole('button', { name: /^予報分布/ })
  await expect(slider).toBeEnabled({ timeout: 30000 })
  await slider.fill('10')
  await toggle.click()
  const map = page.getByRole('group', { name: '予報格子' })
  await expect(map.getByRole('button')).toHaveCount(25)
  await expect(map.getByRole('button', { name: /槍ヶ岳最寄り/ })).toHaveText('0%')
  const nw = map.getByRole('button').nth(1)
  await nw.click()
  const selected = page.locator('.distribution-reading')
  await expect(selected).toContainText('36.550°N 137.375°E')
  await expect(selected).toContainText('雲量 100%')
  await page.getByRole('button', { name: '500 hPa' }).click()
  await expect(selected).toContainText(
    Math.round(fixture.hourly.geopotential_height_500hPa[10]).toLocaleString('ja-JP'),
  )
  await slider.fill('11')
  await expect(page.getByRole('alert')).toHaveCount(0)
  await expect(map.getByRole('button', { name: /槍ヶ岳最寄り/ })).toHaveText('欠損')
  await expect(selected).toContainText('雲量 0%')
  await expect(page.locator('#distribution')).toContainText('25格子中24格子')
  await page.keyboard.press('Escape')
  await expect(toggle).toContainText('一部欠損')
  await expect(page.locator('.forecast-summary')).toContainText('最寄り格子欠損')
  await slider.fill('12')
  await expect(page.getByRole('alert')).toContainText('データが足りません')
  await slider.fill('13')
  await expect(page.getByRole('alert')).toHaveCount(0)
  await expect(toggle).not.toContainText('一部欠損')
})
