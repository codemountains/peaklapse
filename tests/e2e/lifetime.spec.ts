import { test, expect } from '@playwright/test'

test('画質を戻すと不要タイルを破棄し、終了時は描画リソースを解放する', async ({ page }) => {
  const errors: string[] = []
  page.on('pageerror', (e) => errors.push(e.message))
  page.on('console', (m) => {
    if (m.type() === 'error') errors.push(m.text())
  })
  await page.goto('/tests/bench/lifetime.html')
  const report = page.locator('#report')
  await expect(report).not.toBeEmpty({ timeout: 60000 })
  const results = JSON.parse((await report.textContent())!)
  console.log('解放確認', results)
  expect(results).toHaveLength(2)
  for (const r of results) {
    expect(r.inputs[0]).toBeGreaterThan(r.inputs[1])
    expect(r.inputs[4]).toBeLessThanOrEqual(r.inputs[1] + 4)
    expect(r.canvases).toBe(0)
    expect(r.after).toBe(0)
    expect(r.textures).toBe(0)
  }
  expect(errors).toEqual([])
})
