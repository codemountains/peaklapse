import { expect, test, type Page } from '@playwright/test'
import msm from '../fixtures/jma_msm.json' with { type: 'json' }
import gfs from '../fixtures/gfs.json' with { type: 'json' }
import ifs from '../fixtures/ecmwf_ifs.json' with { type: 'json' }
import { extendForecast } from '../fixtures/forecast'

const fixtures = { jma_msm: msm, gfs_global: gfs, ecmwf_ifs025: ifs }
const button = (page: Page, name: string) => page.getByRole('button', { name, exact: true })
const slider = (page: Page) => page.getByRole('slider', { name: '予報対象時刻' })

async function open(page: Page, query = '', failOnce = false) {
  const requests: string[] = []
  await page.clock.setFixedTime(new Date(msm.hourly.time[0] + 'Z'))
  await page.route('https://api.open-meteo.com/v1/forecast*', (route) => {
    const id = new URL(route.request().url()).searchParams.get('models') as keyof typeof fixtures
    requests.push(id)
    if (failOnce && id === 'ecmwf_ifs025') {
      failOnce = false
      return route.fulfill({ status: 503, json: { error: true } })
    }
    const row = id === 'jma_msm' ? extendForecast(msm, 96, undefined, 64) : extendForecast(fixtures[id])
    return route.fulfill({ json: row })
  })
  await page.goto('/' + query)
  await expect(slider(page)).toBeEnabled({ timeout: 30000 })
  await expect(page.locator('canvas')).toHaveAttribute('data-pending', '0')
  return requests
}

test.use({ reducedMotion: 'reduce', viewport: { width: 1200, height: 800 } })

test('日時を指定し、同じ地点の比較列とグラフの値、3Dの描画をキーボードで切り替える', async ({
  page,
}) => {
  const requests = await open(page)
  const press = async (name: string) => button(page, name).press('Enter')
  await press('設定')
  await press('低')
  await press('閉じる')
  await press('時刻を指定')
  const time = page.getByLabel('予報日時（日本時間）')
  await time.fill('2026-12-24T00:00')
  await press('移動')
  await expect(slider(page)).toHaveValue('2')
  expect(requests).toEqual(['jma_msm'])
  await press('地点・モデル比較')
  const point = page.getByRole('combobox', { name: '予報地点' })
  await expect(point).toBeFocused()
  await expect(point).toHaveValue('槍ヶ岳')
  const table = page.locator('#comparison table')
  const temperatures = table.locator('tbody tr:first-child td')
  await expect(temperatures).toHaveText(['-5.4', '-5.2', '-5.6'])
  await expect(table.locator('tfoot tr:first-child time')).toHaveText(['22:00', '22:00', '22:00'])
  await expect(table.locator('tfoot')).toContainText('次回切り替え 12/23 23:00 JST')
  await expect(table.locator('tfoot')).toContainText('一部欠損')
  await point.selectOption('笠ヶ岳')
  await expect(temperatures.first()).toHaveText('-4.5')
  await expect(page.locator('.summit-reading')).toContainText('-5.4 °C')
  const canvas = page.locator('canvas')
  const pose = () =>
    canvas.evaluate(({ dataset }) => [dataset.x, dataset.z, dataset.heading, dataset.altitude])
  const camera = await pose()
  const check = async (model: string, numbers: string[]) => {
    await expect(canvas).toHaveAttribute('data-model', model)
    await expect(canvas).toHaveAttribute('data-minute', '120')
    const active = table.locator('tbody td[data-active=true]')
    for (const [key, row, value] of [
      ['temperatureC', 0, numbers[0]],
      ['windSpeedMs', 1, numbers[1]],
      ['precipitationMm', 4, numbers[2]],
    ] as const) {
      await expect(active.nth(row)).toHaveText(value)
      await expect(page.locator('.time-values .' + key)).toContainText(value)
    }
    expect(await pose()).toEqual(camera)
  }
  await check('jma_msm', ['-4.5', '13.5', '2.3'])
  // Sample only the scene. With a fixed quality, returning to the first
  // model at the same time must restore the very same clouds and rain.
  const scene = () => page.screenshot({ clip: { x: 450, y: 185, width: 300, height: 300 } })
  // The render loop submits the frame before the browser compositor presents
  // it. Wait for the low-quality tiles and two identical landscape captures
  // before taking the reference, including on WebKit with GPU compositing.
  await expect(canvas).toHaveAttribute('data-pending', '0')
  await expect(canvas).toHaveAttribute('data-moving', 'false')
  let first = await scene()
  await expect
    .poll(async () => {
      const next = await scene()
      const stable = first.equals(next)
      first = next
      return stable
    })
    .toBe(true)
  await press('NOAA GFS を3Dに表示')
  await check('gfs', ['-4.0', '11.9', '1.2'])
  await expect.poll(async () => (await scene()).equals(first)).toBe(false)
  await press('JMA MSM を3Dに表示')
  await check('jma_msm', ['-4.5', '13.5', '2.3'])
  await expect.poll(async () => (await scene()).equals(first)).toBe(true)
  await slider(page).press('Shift+ArrowRight')
  await expect(canvas).toHaveAttribute('data-minute', '121')
  await expect(page.locator('.point-info')).toContainText('12/24 00:01 JST')
  await slider(page).press('End')
  await expect(page.getByRole('alert')).toBeVisible()
  await expect(temperatures.first()).toHaveText('—')
  await expect(page.locator('.time-values .temperatureC')).toContainText('—')
  await press('地形から選ぶ')
  await expect(page.getByRole('alert')).toHaveCount(0)
  await page.keyboard.press('Enter')
  await expect(point).toHaveValue('選択地点')
  await expect(page.getByRole('alert')).toBeVisible()
  await slider(page).press('Home')
  await expect(page.getByRole('alert')).toHaveCount(0)
  await expect(page.locator('.selected-point')).toBeVisible()
  await page.keyboard.press('Escape')
  await expect(button(page, '地点・モデル比較')).toBeFocused()
  expect(requests.sort()).toEqual(Object.keys(fixtures).sort())
})

test('数日先の同じ日時でGFSとIFSを描画し、MSMの期限直後は気象表示を消す', async ({ page }) => {
  const requests = await open(page)
  const canvas = page.locator('canvas')
  const time = slider(page)
  await button(page, '設定').click()
  await button(page, '低').click()
  await button(page, '閉じる').click()
  await button(page, '時刻を指定').click()
  await page.getByLabel('予報日時（日本時間）').fill('2026-12-28T08:30')
  await button(page, '移動').click()
  const alert = page.getByRole('alert')
  await expect(alert).toContainText('JMA MSM の予報範囲外')
  await expect(page.locator('.forecast-events time')).toHaveText('12/26 13:00まで')
  await expect(canvas).toHaveAttribute('data-model', '')
  await button(page, '地点・モデル比較').click()
  const table = page.locator('#comparison table')
  await expect(table.locator('.forecast-ends time')).toHaveText([
    '12/26 13:00',
    '12/30 21:00',
    '12/30 21:00',
  ])
  await expect(table.locator('tfoot')).toContainText('予報範囲外')
  await expect(table.locator('tbody tr:first-child td').first()).toHaveText('—')
  const check = async (model: string) => {
    await expect(time).toHaveAttribute('aria-valuetext', '12/28 08:30 JST')
    await expect(canvas).toHaveAttribute('data-minute', '6390')
    await expect(canvas).toHaveAttribute('data-model', model)
    await expect(alert).toHaveCount(0)
    await expect(page.locator('.forecast-summary')).toContainText('時刻補間')
  }
  await button(page, 'NOAA GFS を3Dに表示').click()
  await check('gfs')
  await expect(canvas).toHaveAttribute('data-pending', '0')
  const scene = () => page.screenshot({ clip: { x: 450, y: 185, width: 300, height: 300 } })
  const gfsScene = await scene()
  await button(page, 'ECMWF IFS を3Dに表示').click()
  await check('ecmwf_ifs')
  await expect.poll(async () => (await scene()).equals(gfsScene)).toBe(false)
  await time.press('PageUp')
  await expect(time).toHaveAttribute('aria-valuetext', '12/29 08:30 JST')
  await time.press('PageDown')
  await check('ecmwf_ifs')
  await button(page, 'JMA MSM を3Dに表示').click()
  await expect(alert).toContainText('予報範囲外')
  await expect(time).toHaveAttribute('aria-valuetext', '12/28 08:30 JST')
  await expect(canvas).toHaveAttribute('data-model', '')
  await expect(page.locator('.forecast-summary')).toHaveCount(0)
  await expect(page.locator('.time-values .windSpeedMs')).toContainText('—')
  await button(page, '閉じる').click()
  await button(page, '設定').click()
  await expect(page.locator('.forecast-details')).toContainText('予報範囲外')
  await button(page, '閉じる').click()
  await button(page, '最終時刻に移動').click()
  await expect(time).toHaveAttribute('aria-valuetext', '12/26 13:00 JST')
  await expect(canvas).toHaveAttribute('data-model', 'jma_msm')
  await time.press('Shift+ArrowRight')
  await expect(time).toHaveAttribute('aria-valuetext', '12/26 13:01 JST')
  await expect(alert).toContainText('予報範囲外')
  await expect(canvas).toHaveAttribute('data-model', '')
  expect(requests.sort()).toEqual(Object.keys(fixtures).sort())
})

test('比較中に正時をまたいで復帰すると、選択中の日時を保って3モデルを入れ替える', async ({ page }) => {
  await open(page)
  await button(page, '地点・モデル比較').click()
  const times = page.locator('#comparison tfoot tr:first-child time')
  await expect(times).toHaveText(['22:00', '22:00', '22:00'])
  await slider(page).fill('51')
  const next = Date.parse(msm.hourly.time[1] + 'Z')
  const requests: string[] = []
  await page.route('https://api.open-meteo.com/v1/forecast*', (route) => {
    const id = new URL(route.request().url()).searchParams.get('models') as keyof typeof fixtures
    requests.push(id)
    const row =
      id === 'jma_msm' ? extendForecast(msm, 96, next, 49) : extendForecast(fixtures[id], 168, next)
    return route.fulfill({ json: row })
  })
  await page.clock.setFixedTime(new Date(next + 3 * 60_000))
  await page.evaluate(() => document.dispatchEvent(new Event('visibilitychange')))
  await expect(times).toHaveText(['23:03', '23:03', '23:03'])
  await expect(page.locator('#comparison tfoot')).toContainText('次回切り替え 12/24 00:00 JST')
  await expect(slider(page)).toHaveValue('50')
  await expect(slider(page)).toHaveAttribute('aria-valuetext', '12/26 01:00 JST')
  await expect(page.getByRole('alert')).toContainText('予報範囲外')
  await expect(page.locator('.forecast-events time')).toHaveText('12/25 23:00まで')
  expect(requests.sort()).toEqual(Object.keys(fixtures).sort())
})

test('移動後のカメラ・予報地点と日時を共有し、コピーしたリンクから復元する', async ({ page }) => {
  await page.addInitScript(() => {
    Object.defineProperty(navigator, 'clipboard', {
      value: { writeText: async (text: string) => sessionStorage.setItem('copied', text) },
    })
  })
  const requests = await open(
    page,
    '?backend=webgl2&view=aerial&point=南岳&model=ecmwf_ifs&time=2026-12-23T21:32Z',
  )
  const canvas = page.locator('canvas')
  await expect(slider(page)).toHaveAttribute('aria-valuetext', '12/24 06:32 JST')
  await expect(button(page, '視点プリセット 南東上空')).toBeVisible()
  const pose = () =>
    canvas.evaluate(({ dataset }) =>
      [dataset.x, dataset.z, dataset.heading, dataset.altitude].map(Number),
    )
  const start = await pose()
  await page.mouse.move(500, 410)
  await page.mouse.down({ button: 'right' })
  await page.mouse.move(545, 428, { steps: 5 })
  await page.mouse.up({ button: 'right' })
  await expect.poll(async () => Math.abs(start[2] - (await pose())[2])).toBeGreaterThan(5)
  await expect(canvas).toHaveAttribute('data-moving', 'false')
  const moved = await pose()
  await button(page, '共有リンクをコピー').click()
  await expect(page.getByText('リンクをコピーしました')).toBeVisible()
  const link = await page.evaluate(() => sessionStorage.getItem('copied'))
  expect(link).toBe(page.url())
  const params = new URL(link!).searchParams
  expect(params.get('area')).toBe('yari')
  expect(params.get('camera')?.split(',')).toHaveLength(6)
  await page.reload()
  await expect(slider(page)).toBeEnabled({ timeout: 30000 })
  await expect(canvas).toHaveAttribute('data-model', 'ecmwf_ifs')
  await expect(canvas).toHaveAttribute('data-minute', '512')
  await expect(canvas).toHaveAttribute('data-backend', 'WebGL2')
  await expect(page.locator('.time-values strong')).toHaveText('南岳')
  await expect(button(page, '視点プリセット 南東上空')).toBeVisible()
  await expect
    .poll(async () => Math.max(...(await pose()).map((n, i) => Math.abs(n - moved[i]))))
    .toBeLessThan(0.01)
  expect(requests).toEqual(['ecmwf_ifs025', 'ecmwf_ifs025'])
})

test.describe('スマートフォン', () => {
  test.use({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true })
  test('期間外の案内、日出・日没、任意地点、部分失敗からの再取得と手動コピー', async ({ page }) => {
    await page.addInitScript(() => Object.defineProperty(navigator, 'clipboard', { value: undefined }))
    await open(page, '?area=yari&time=2025-12-23T13:00Z', true)
    await expect(page.getByText(/予報期間外/)).toBeVisible()
    await expect(slider(page)).toHaveValue('0')
    const tap = (name: string) => button(page, name).tap()
    await tap('お知らせを閉じる')
    for (const event of ['日の出', '日の入り']) {
      const marker = page.getByRole('button', { name: new RegExp('^' + event) })
      const time = (await marker.getAttribute('aria-label'))!.match(/\d\d:\d\d/)![0]
      await marker.tap()
      await expect(slider(page)).toHaveAttribute('aria-valuetext', '12/24 ' + time + ' JST')
    }
    await tap('地点・モデル比較')
    const panel = page.locator('#comparison')
    await expect(panel).toContainText('取得失敗')
    await expect(panel).toContainText('予報を取得できませんでした')
    await tap('全モデルを再確認')
    await expect(panel.locator('tfoot tr:first-child time')).toHaveCount(3)
    await expect(panel).not.toContainText('取得失敗')
    await tap('地形から選ぶ')
    await page.touchscreen.tap(180, 445)
    await expect(panel.getByRole('combobox')).toHaveValue('選択地点')
    await expect(panel.locator('.summit-reading')).toBeVisible()
    await tap('比較表を折りたたむ')
    await tap('ECMWF IFS を3Dに表示')
    await expect(page.locator('canvas')).toHaveAttribute('data-model', 'ecmwf_ifs')
    await expect(page.locator('.time-values strong')).toHaveText('選択地点')
    await expect(page.locator('.forecast-trends svg')).toHaveCount(3)
    for (const [width, height] of [
      [390, 844],
      [320, 568],
      [844, 390],
      [568, 320],
    ]) {
      await page.setViewportSize({ width, height })
      await tap('比較表を展開')
      await expect(slider(page)).toBeVisible()
      const rect = (await panel.boundingBox())!
      expect(rect.x + rect.width).toBeLessThanOrEqual(width)
      expect(rect.y + rect.height).toBeLessThanOrEqual(
        (await page.locator('.control-dock').boundingBox())!.y,
      )
      expect(await panel.evaluate((el) => el.scrollWidth - el.clientWidth)).toBe(0)
      await tap('比較表を折りたたむ')
    }
    await tap('閉じる')
    await tap('共有リンクをコピー')
    const input = page.getByRole('textbox', { name: '共有リンク' })
    await expect(input).toHaveValue(page.url())
    expect(new URL(page.url()).searchParams.get('point')?.split(',')).toHaveLength(3)
  })
})
