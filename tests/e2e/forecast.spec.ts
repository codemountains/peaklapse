import { expect, test, type Page } from '@playwright/test'
import msm from '../fixtures/jma_msm.json' with { type: 'json' }
import gfs from '../fixtures/gfs.json' with { type: 'json' }
import ifs from '../fixtures/ecmwf_ifs.json' with { type: 'json' }
import scenarios from '../fixtures/phase2.json' with { type: 'json' }
import { extendForecast } from '../fixtures/forecast'

const api = 'https://api.open-meteo.com/v1/forecast*'
const fixtures = {
  jma_msm: extendForecast(msm, 96, undefined, 64),
  gfs_global: extendForecast(gfs),
  ecmwf_ifs025: extendForecast(ifs),
}
const errors = new WeakMap<Page, string[]>()
test.beforeEach(async ({ page }) => {
  const failures: string[] = []
  errors.set(page, failures)
  page.on('pageerror', (error) => failures.push(error.message))
  page.on('console', (message) => {
    if (
      message.type() === 'error' &&
      message.location().url.startsWith('https://api.open-meteo.com/') &&
      message.text().includes('503')
    )
      return
    if (
      message.type() === 'error' ||
      /validation error|shader error|failed to compile|TSL:/i.test(message.text())
    )
      failures.push(message.text())
  })
  await page.clock.setFixedTime(new Date(msm.hourly.time[0] + ':00Z'))
})
test.afterEach(({ page }) => {
  expect(errors.get(page)).toEqual([])
})

test('日付をまたいで再生し、補間時刻と視点を保って3モデルを比較できる', async ({ page }) => {
  const requests: string[] = []
  await page.route(api, (route) => {
    const model = new URL(route.request().url()).searchParams.get('models') as keyof typeof fixtures
    requests.push(model)
    return route.fulfill({ json: fixtures[model] })
  })
  await page.goto('/')
  const button = (name: string) => page.getByRole('button', { name, exact: true })
  const slider = page.getByRole('slider', { name: '予報対象時刻' })
  await expect(slider).toBeEnabled({ timeout: 30000 })
  await expect(slider).toHaveAttribute('max', '167')
  await expect(slider).toHaveAttribute('step', 'any')
  await expect(slider).toHaveAttribute('aria-valuetext', '12/23 22:00 JST')
  await expect(page.getByRole('button', { name: /天候プリセット/ })).toHaveCount(0)
  await button('設定').click()
  await expect(page.getByRole('slider', { name: '雲底高度' })).toHaveCount(0)
  await page.getByText('気圧面ごとの予報値').click()
  await expect(page.getByRole('table').locator('tbody tr')).toHaveCount(5)
  await expect(page.locator('tr.representative')).toContainText('700')
  await button('閉じる').click()
  await slider.press('ArrowRight')
  await expect(slider).toHaveValue('1')
  await slider.press('Shift+ArrowRight')
  await expect(slider).toHaveAttribute('aria-valuetext', '12/23 23:01 JST')
  await button('時刻を再生').click()
  await expect.poll(async () => Number(await slider.inputValue())).toBeGreaterThanOrEqual(2)
  await button('一時停止').click()
  const summary = page.locator('.forecast-summary')
  const paused = await slider.inputValue()
  const forecast = await summary.innerText()
  await slider.fill('0')
  await slider.fill(paused)
  await expect(summary).toHaveText(forecast, { useInnerText: true })
  await slider.fill('2')
  await expect(slider).toHaveAttribute('aria-valuetext', '12/24 00:00 JST')
  await expect(summary).toContainText('56%')
  const pose = () =>
    page
      .locator('canvas')
      .evaluate((el) => [el.dataset.x, el.dataset.altitude, el.dataset.z, el.dataset.heading])
  const camera = await pose()
  await button('予報モデル JMA MSM').click()
  await page.getByRole('button', { name: /^NOAA GFS/ }).click()
  await expect(summary).toContainText('100%')
  await expect(slider).toHaveValue('2')
  expect(await pose()).toEqual(camera)
  await button('予報モデル NOAA GFS').click()
  await page.getByRole('button', { name: /^ECMWF IFS/ }).click()
  await expect(summary).toContainText('81%')
  await expect(slider).toHaveValue('2')
  expect(await pose()).toEqual(camera)
  await button('設定').click()
  await page.getByText('気圧面ごとの予報値').click()
  await expect(page.getByRole('table').locator('tbody tr')).toHaveCount(4)
  await button('閉じる').click()
  await button('予報モデル ECMWF IFS').click()
  await page.getByRole('button', { name: /^JMA MSM/ }).click()
  await expect(summary).toContainText('56%')
  await expect(slider).toHaveValue('2')
  await slider.fill('10.5')
  await expect(slider).toHaveAttribute('aria-valuetext', '12/24 08:30 JST')
  await expect(summary).toContainText('補間')
  await button('予報モデル JMA MSM').click()
  await page.getByRole('button', { name: /^ECMWF IFS/ }).click()
  await expect(slider).toHaveValue('10.5')
  await expect(summary).toContainText('補間')
  await expect(page.getByRole('alert')).toHaveCount(0)
  expect(await pose()).toEqual(camera)
  expect(requests).toEqual(['jma_msm', 'gfs_global', 'ecmwf_ifs025'])
  await slider.press('End')
  await expect(slider).toHaveAttribute('aria-valuetext', '12/30 21:00 JST')
  await expect(summary).toContainText('最寄り格子の予報')
  await expect(page.getByRole('alert')).toHaveCount(0)
})

test('WebGL2 で多層雲、雨、雪を切り替え、同じ時刻の描画を再現できる', async ({ page }) => {
  await page.setViewportSize({ width: 960, height: 640 })
  await page.route(api, (route) => route.fulfill({ json: scenarios }))
  await page.goto('/?backend=webgl2')
  const slider = page.getByRole('slider', { name: '予報対象時刻' })
  const summary = page.locator('.forecast-summary')
  const button = (name: string) => page.getByRole('button', { name, exact: true })
  await expect(slider).toBeEnabled({ timeout: 30000 })
  await expect(page.locator('canvas')).toHaveAttribute('data-backend', 'WebGL2')
  await slider.fill('11')
  await expect(summary).toContainText('推定雲層 2 層')
  await button('設定').click()
  await expect(page.locator('.decks li')).toHaveCount(2)
  await button('低').click()
  await button('閉じる').click()
  await page.waitForFunction(() => document.querySelector('canvas')?.dataset.pending === '0')
  // Compare only the landscape, outside controls and the timestamp. Low quality
  // has a fixed scale, so automatic resolution changes cannot affect the pixels.
  const landscape = () => page.screenshot({ clip: { x: 250, y: 160, width: 460, height: 280 } })
  await slider.fill('12')
  await expect(summary).toContainText('降水 6 mm')
  await page.waitForTimeout(500)
  const rain = await landscape()
  await slider.fill('13')
  await expect(summary).toContainText('雪 2.8 cm')
  await expect.poll(async () => (await landscape()).equals(rain)).toBe(false)
  await slider.fill('12')
  await expect.poll(async () => (await landscape()).equals(rain)).toBe(true)
})

test('モバイルで予報エラーから復旧し、欠損時は別の時刻へ移動できる', async ({ page }) => {
  await page.setViewportSize({ width: 320, height: 568 })
  let failed = false
  await page.route(api, (route) => {
    if (!failed) {
      failed = true
      return route.fulfill({
        status: 503,
        headers: { 'access-control-allow-origin': '*' },
        json: { error: true },
      })
    }
    const values = msm.hourly.cloud_cover_700hPa.map((v, i) => (i === 1 ? null : v))
    return route.fulfill({ json: { ...msm, hourly: { ...msm.hourly, cloud_cover_700hPa: values } } })
  })
  await page.goto('/')
  const alert = page.getByRole('alert')
  const slider = page.getByRole('slider', { name: '予報対象時刻' })
  await expect(alert).toContainText('予報を取得できませんでした', { timeout: 30000 })
  await expect(slider).toBeDisabled()
  await page.getByRole('button', { name: '再試行' }).click()
  await expect(alert).toHaveCount(0)
  await expect(slider).toBeEnabled()
  await slider.fill('1')
  await expect(alert).toContainText('データが足りません')
  await expect(page.locator('.forecast-summary b')).toHaveCount(0)
  await slider.fill('2')
  await expect(alert).toHaveCount(0)
  await expect(page.locator('.forecast-summary')).toContainText('56%')
  await page.getByRole('button', { name: '設定', exact: true }).click()
  await page.getByRole('button', { name: '開発者モード' }).click()
  await page.getByRole('button', { name: 'モック天候を使う' }).click()
  await expect(page.getByRole('button', { name: '天候プリセット 雲海' })).toBeVisible()
  await page.getByRole('button', { name: '予報に戻る' }).click()
  await expect(slider).toHaveValue('2')
  await expect(page.locator('.forecast-summary')).toContainText('56%')
})
