import { expect, test } from '@playwright/test'
import msm from '../fixtures/jma_msm.json' with { type: 'json' }
import gfs from '../fixtures/gfs.json' with { type: 'json' }

const api = 'https://api.open-meteo.com/v1/forecast*'
test.beforeEach(async ({ page }) => {
  await page.clock.setFixedTime(new Date(msm.hourly.time[0] + ':00Z'))
})

test('予報時刻・視点を固定してモデルを往復し、日付をまたいで再生できる', async ({ page }) => {
  const requests: string[] = []
  await page.route(api, (route) => {
    const model = new URL(route.request().url()).searchParams.get('models')!
    requests.push(model)
    return route.fulfill({ json: model === 'jma_msm' ? msm : gfs })
  })
  await page.goto('/')
  const button = (name: string) => page.getByRole('button', { name, exact: true })
  const slider = page.getByRole('slider', { name: '予報対象時刻' })
  await expect(slider).toBeEnabled({ timeout: 30000 })
  await expect(slider).toHaveAttribute('max', '23')
  await expect(slider).toHaveAttribute('aria-valuetext', '12/23 22:00 JST')
  await expect(page.getByRole('button', { name: /天候プリセット/ })).toHaveCount(0)
  await button('設定').click()
  await expect(page.getByRole('slider', { name: '雲底高度' })).toHaveCount(0)
  await page.getByText('気圧面ごとの予報値').click()
  await expect(page.getByRole('table').locator('tbody tr')).toHaveCount(5)
  await expect(page.locator('tr.representative')).toContainText('700')
  await button('閉じる').click()
  await slider.press('ArrowRight')
  await button('時刻を再生').click()
  await expect(slider).toHaveValue('2')
  await button('一時停止').click()
  await expect(slider).toHaveAttribute('aria-valuetext', '12/24 00:00 JST')
  const summary = page.locator('.forecast-summary')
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
  await page.getByRole('button', { name: /^JMA MSM/ }).click()
  await expect(summary).toContainText('56%')
  await expect(slider).toHaveValue('2')
  expect(requests).toEqual(['jma_msm', 'gfs_global'])
  await slider.press('End')
  await expect(slider).toHaveAttribute('aria-valuetext', '12/24 21:00 JST')
})

test('モバイルで予報エラーから復旧し、欠損時は別の時刻へ移動できる', async ({ page }) => {
  await page.setViewportSize({ width: 320, height: 568 })
  let failed = false
  await page.route(api, (route) => {
    if (!failed) {
      failed = true
      return route.fulfill({ status: 503, json: { error: true } })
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
