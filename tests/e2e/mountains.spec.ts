import { expect, test, type Page } from '@playwright/test'
import msm from '../fixtures/jma_msm.json' with { type: 'json' }
import gfs from '../fixtures/gfs.json' with { type: 'json' }
import ifs from '../fixtures/ecmwf_ifs.json' with { type: 'json' }

const fixtures = { jma_msm: msm, gfs_global: gfs, ecmwf_ifs025: ifs }
const button = (page: Page, name: string) => page.getByRole('button', { name, exact: true })
const openSearch = (page: Page) => button(page, '山を検索').click()
const ready = async (page: Page, area: string) => {
  const canvas = page.locator('canvas')
  await expect(canvas).toHaveAttribute('data-area', area)
  await expect(page.getByRole('slider', { name: '予報対象時刻' })).toBeEnabled({ timeout: 30000 })
  await expect(canvas).toHaveAttribute('data-pending', '0')
}

test.use({ reducedMotion: 'reduce', viewport: { width: 1200, height: 800 } })

async function forecasts(page: Page, failFuji = false) {
  const queries: string[] = []
  await page.clock.setFixedTime(new Date(msm.hourly.time[0] + 'Z'))
  await page.route('https://api.open-meteo.com/v1/forecast*', (route) => {
    const params = new URL(route.request().url()).searchParams
    const model = params.get('models') as keyof typeof fixtures
    const latitude = Number(params.get('latitude')!.split(',')[0])
    const longitude = Number(params.get('longitude')!.split(',')[0])
    const fuji = latitude === 35.360738 && longitude === 138.727373
    queries.push([latitude, longitude, model].join('/'))
    if (fuji && failFuji) {
      failFuji = false
      return route.fulfill({ status: 503 })
    }
    // Rebase the archived single-cell fixtures for deterministic offline tests.
    const fixture = fixtures[model]
    return route.fulfill({ json: fuji ? { ...fixture, latitude, longitude } : fixture })
  })
  return queries
}

test('別名で検索してお気に入りから再訪し、山域固有の視点と予報を共有する', async ({ page }) => {
  const queries = await forecasts(page)
  const manifests: string[] = []
  page.on('request', (r) => {
    if (r.url().endsWith('/manifest.json')) manifests.push(new URL(r.url()).pathname)
  })
  await page.goto('/?model=gfs&view=hotaka&time=2026-12-23T21:30Z')
  await ready(page, 'yari')
  expect(manifests).toEqual(['/assets/terrain/manifest.json'])
  const sunrise = page.getByRole('button', { name: /^日の出/ })
  const previous = await sunrise.getAttribute('aria-label')
  await openSearch(page)
  const dialog = page.getByRole('dialog', { name: '山を検索' })
  await expect(dialog).toContainText('17,055 件')
  await button(page, '3D対応').click()
  await expect(dialog).toContainText('207 件')
  await page.getByRole('searchbox').fill('剣ヶ峯')
  await button(page, '富士山をお気に入りに追加').click()
  await button(page, '富士山を表示').click()
  await ready(page, 'fuji')
  expect(manifests).toEqual(['/assets/terrain/manifest.json', '/assets/fuji/terrain/manifest.json'])
  expect(queries).toEqual(['36.342024/137.647643/gfs_global', '35.360738/138.727373/gfs_global'])
  await expect(page.locator('.summits')).toContainText('富士山 3,776 m')
  await expect(page.locator('.summits')).not.toContainText('槍ヶ岳')
  await expect(page.locator('canvas')).toHaveAttribute('data-minute', '510')
  await expect(sunrise).not.toHaveAttribute('aria-label', previous!)
  await button(page, '視点プリセット 北東上空').click()
  await page.getByRole('button', { name: /^火口上空/ }).click()
  await expect(page.locator('canvas')).toHaveAttribute('data-altitude', '4910')
  await button(page, '共有リンクをコピー').click()
  const shared = new URL(page.url()).searchParams
  expect(shared.get('area')).toBe('fuji')
  expect(shared.get('view')).toBe('crater')
  expect(shared.get('model')).toBe('gfs')
  expect(shared.get('camera')?.split(',')).toHaveLength(6)
  await page.reload()
  await ready(page, 'fuji')
  await expect(page.locator('canvas')).toHaveAttribute('data-altitude', '4910')
  await expect(page.locator('canvas')).toHaveAttribute('data-minute', '510')
  await openSearch(page)
  await page.getByRole('searchbox').fill('えちぜんだけ')
  await page.getByRole('searchbox').press('Enter')
  await expect(page.locator('.time-values strong')).toHaveText('愛鷹山（越前岳）')
  await expect(page.getByRole('row', { name: /取得 JST/ }).locator('time')).toHaveCount(3)
  await expect(page.locator('.point-info')).toContainText('35.2381°N 138.7940°E')
  await expect(page.locator('.summit-reading')).toContainText('富士山山頂')
  expect(manifests).toHaveLength(3)
  expect(queries.slice(2).every((q) => q.startsWith('35.360738/138.727373/'))).toBe(true)
  expect(new URL(page.url()).searchParams.has('camera')).toBe(false)
  await openSearch(page)
  await button(page, 'お気に入り').click()
  await expect(dialog.getByRole('listitem')).toHaveCount(1)
  await button(page, '富士山を表示').click()
  await expect(page.locator('.time-values strong')).toHaveText('富士山')
  await expect(page.locator('#comparison')).toHaveCount(0)
})

test.describe('スマートフォン', () => {
  test.use({ hasTouch: true, isMobile: true, viewport: { width: 390, height: 844 } })
  test('未対応のURL、全国検索の取得失敗、未対応地点と予報の再試行をタッチで確認する', async ({
    page,
  }) => {
    await forecasts(page, true)
    await page.route('**/mountainset-jp/*.json', (route) => route.fulfill({ status: 503 }), { times: 1 })
    await page.goto('/?area=other&point=1,2,3&camera=0,2000,100,0,0,100')
    await ready(page, 'yari')
    await expect(page.getByText(/未対応の山域/)).toBeVisible()
    await button(page, 'お知らせを閉じる').tap()
    await button(page, '山を検索').tap()
    const dialog = page.getByRole('dialog')
    await expect(dialog).toContainText('全国の山を取得できず')
    await expect(button(page, '富士山を表示')).toBeVisible()
    await button(page, '再試行').tap()
    await expect(dialog).toContainText('17,055 件')
    await page.getByRole('searchbox').fill('筑波山')
    await expect(dialog).toContainText('3D未対応')
    await expect(dialog.locator('button.mountain-result')).toHaveCount(0)
    await page.getByRole('searchbox').fill('エベレスト')
    await expect(dialog).toContainText('対応する山がありません')
    await page.getByRole('searchbox').fill('Fujisan')
    await button(page, '富士山を表示').tap()
    await expect(page.getByRole('alert')).toContainText('予報を取得できませんでした')
    await expect(page.locator('.forecast-summary')).toHaveCount(0)
    await button(page, '再試行').tap()
    await ready(page, 'fuji')
  })
})
test('読み込み中に別の山へ切り替え、古い地形の失敗を無視し、現山域の失敗から復帰する', async ({
  page,
}) => {
  await forecasts(page)
  let finish!: () => void
  const delayed = new Promise<void>((resolve) => {
    finish = resolve
  })
  const path = '**/assets/fuji/terrain/manifest.json'
  await page.route(
    path,
    async (route) => {
      await delayed
      await route.fulfill({ status: 503 })
    },
    { times: 1 },
  )
  const pending = page.waitForRequest(path)
  await page.goto('/?area=fuji&backend=webgl2')
  await pending
  await openSearch(page)
  await button(page, '槍ヶ岳を表示').click()
  await ready(page, 'yari')
  finish()
  await expect(page.locator('canvas')).toHaveAttribute('data-area', 'yari')
  await expect(page.getByRole('alert')).toHaveCount(0)
  await page.route(path, (route) => route.fulfill({ status: 503 }), { times: 1 })
  await openSearch(page)
  await button(page, '富士山を表示').click()
  await expect(page.getByRole('alert')).toContainText('風景を表示できませんでした')
  await expect(page.locator('canvas, .summits')).toHaveCount(0)
  await button(page, '再読み込み').click()
  await ready(page, 'fuji')
  await expect(page.locator('canvas')).toHaveAttribute('data-backend', 'WebGL2')
})
