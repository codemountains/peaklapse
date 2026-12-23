import type { Page } from '@playwright/test'

// Keep the rendering benchmarks independent of the network and today's forecast.
export async function stubForecast(page: Page) {
  await page.route('https://api.open-meteo.com/v1/forecast*', (route) =>
    route.fulfill({ json: {}, headers: { 'access-control-allow-origin': '*' } }),
  )
}

export async function enableMockWeather(page: Page) {
  const button = (name: string) => page.getByRole('button', { name, exact: true })
  await button('設定').click()
  await button('開発者モード').click()
  await button('モック天候を使う').click()
  await button('天候プリセット 雲海').waitFor()
}
