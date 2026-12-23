import { expect, test, type Page } from '@playwright/test'
import { mkdirSync, writeFileSync } from 'node:fs'
import { stubForecast, enableMockWeather } from '../bench/mockWeather'

const dir = 'output/playwright/tmp'
const issues = new WeakMap<Page, string[]>()
const shot = (page: Page, name: string) =>
  page.screenshot({ path: dir + '/' + name + '.png', animations: 'disabled' })
test.use({ viewport: { width: 1440, height: 900 }, reducedMotion: 'reduce' })

test.beforeEach(async ({ page }) => {
  mkdirSync(dir, { recursive: true })
  const errors: string[] = []
  issues.set(page, errors)
  page.on('pageerror', (error) => errors.push(error.message))
  page.on('console', (m) => {
    if (m.type() === 'error' || /(validation error|shader error|failed to compile|TSL:)/i.test(m.text()))
      errors.push(m.text())
  })
})
test.afterEach(async ({ page }) => {
  expect(issues.get(page)).toEqual([])
})

async function settle(page: Page) {
  await page.waitForFunction(() => {
    const d = document.querySelector('canvas')?.dataset
    return d?.pending === '0' && d.moving === 'false' && Number(d.clearance) > 1.69
  })
  // Allow the last LOD morph, shadow refresh and quality change to be presented.
  await page.waitForTimeout(320)
  await expect(page.locator('canvas')).toHaveAttribute('data-pending', '0')
}
async function open(page: Page, gl = false) {
  await stubForecast(page)
  await page.goto(gl ? '/?backend=webgl2' : '/')
  await expect(page.getByRole('button', { name: '設定', exact: true })).toBeVisible({ timeout: 30000 })
  await enableMockWeather(page)
  await expect(page.locator('canvas')).toHaveCount(1)
  await settle(page)
  await expect(page.locator('canvas')).toHaveAttribute(
    'data-backend',
    gl ? 'WebGL2' : process.env.REQUIRE_WEBGPU ? 'WebGPU' : /WebGPU|WebGL2/,
  )
}
async function choose(page: Page, selector: 'weather' | 'view', name: string) {
  await page
    .getByRole('button', { name: selector === 'weather' ? /^天候プリセット/ : /^視点プリセット/ })
    .click()
  await page
    .locator('#' + selector)
    .getByRole('button', { name: new RegExp('^' + name) })
    .click()
  await page.waitForTimeout(220)
  await settle(page)
}
async function time(page: Page, minutes: number) {
  const input = page.getByRole('slider', { name: 'シミュレーション時刻' })
  await input.fill(String(minutes))
  await expect(input).toHaveValue(String(minutes))
  await page.mouse.move(0, 0)
  await page.waitForTimeout(400)
}

test('開発者モードの5天候・5視点・朝夕の実描画', async ({ page }) => {
  await open(page)
  const frames: Record<string, unknown> = {}
  async function save(id: string) {
    const info = await page.locator('canvas').evaluate((c) => ({ ...c.dataset }))
    const png = await shot(page, id)
    expect(png.length).toBeGreaterThan(28000)
    frames[id] = { ...info, bytes: png.length }
  }
  await save('02-sunrise')
  await choose(page, 'weather', '快晴')
  await choose(page, 'view', '南東上空')
  await time(page, 490)
  await save('01-clear')
  await choose(page, 'weather', '雲海')
  await time(page, 411)
  await choose(page, 'view', '槍ヶ岳山頂')
  expect(Number(await page.locator('canvas').getAttribute('data-clearance'))).toBeCloseTo(1.7, 1)
  await save('03-summit')
  await choose(page, 'view', '穂高連峰')
  await save('08-hotaka')
  await choose(page, 'view', '雲海の上')
  await choose(page, 'weather', '点在する雲')
  await save('04-ridge')
  await choose(page, 'weather', '山霧')
  await time(page, 486)
  const altitude = Number(await page.locator('canvas').getAttribute('data-altitude'))
  expect(altitude).toBeGreaterThan(2500)
  expect(altitude).toBeLessThan(3300)
  await save('05-inside')
  await choose(page, 'weather', '曇天')
  await save('09-overcast')
  await choose(page, 'weather', '快晴')
  await choose(page, 'view', '槍沢')
  await save('10-valley')
  await choose(page, 'view', '南東上空')
  await choose(page, 'weather', '雲海')
  await time(page, 1023)
  await save('06-evening')
  await time(page, 1305)
  await save('11-night')
  writeFileSync(dir + '/views.json', JSON.stringify(frames, null, 2) + '\n')
})

test('WebGL2 に切り替えて雲と地形を描画', async ({ page }) => {
  await open(page, true)
  const initial = await shot(page, '12-webgl2')
  expect(initial.length).toBeGreaterThan(160000)
  await choose(page, 'weather', '快晴')
  const clear = await page.screenshot()
  expect(initial.equals(clear)).toBe(false)
})
test.describe('縦長画面', () => {
  test.use({
    viewport: { width: 393, height: 852 },
    deviceScaleFactor: 2,
    hasTouch: true,
    isMobile: true,
  })
  test('スマートフォンサイズの雲海プリセット', async ({ page }) => {
    await open(page)
    await shot(page, '07-mobile')
  })
})
