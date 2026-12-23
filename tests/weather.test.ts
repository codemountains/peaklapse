import { CloudResolution, pixelRatio } from '../src/engine/performance/Resolution'
import { describe, expect, it } from 'vitest'
import { MockWeatherProvider, WeatherDataAdapter, preset } from '../src/weather'
import { daylightHours, jstTime, sunPosition } from '../src/engine/atmosphere/SunController'
import { WeatherRenderer } from '../src/engine/clouds/WeatherRenderer'
import { yari } from '../src/utils/geo'

describe('太陽と日本標準時', () => {
  it('日付境界でブラウザのタイムゾーンに依存しない', () => {
    expect(jstTime('2026-10-10', 0).toISOString()).toEqual('2026-10-09T15:00:00.000Z')
    expect(daylightHours('2026-10-10')).toEqual({ sunrise: 352, sunset: 1041 })
  })
  it('朝日は東、夕日は西、正午には南の空にある', () => {
    expect(sunPosition('2026-10-10', 372).x).toBeGreaterThan(0.95)
    expect(sunPosition('2026-10-10', 1010).x).toBeLessThan(-0.9)
    expect(sunPosition('2026-10-10', 720).z).toBeGreaterThan(0.6)
    expect(sunPosition('2026-10-10', 0).y).toBeLessThan(0)
  })
})

describe('単一モデルと描画パラメータ', () => {
  it.each([
    ['clear', 0, 1200, 2400],
    ['sea', 90, 1200, 2400],
    ['scattered', 40, 2300, 3600],
    ['fog', 85, 2500, 3300],
    ['overcast', 100, 3800, 5000],
  ] as const)('%s の海抜高度・雲量・未取得値と出所を保つ', async (id, coverage, base, top) => {
    const request = { ...yari, model: 'mock' as const, validAt: '2026-10-10T06:12:00+09:00' }
    const source = await new MockWeatherProvider(id).getForecast(request)
    const settings = WeatherDataAdapter.adapt(source.layer)!
    expect(settings).toMatchObject({ coverage, base, top })
    settings.coverage = 54
    expect(source.layer!.coverPct).toBe(coverage)
    expect(source).toMatchObject({
      ...request,
      precipitationMm: null,
      snowfallCm: null,
      shortwaveWm2: null,
    })
    expect(WeatherDataAdapter.adapt(null)).toBeNull()
  })
  it('風向は風が吹いてくる方角で、風速を変えても雲は瞬間移動しない', () => {
    const weather = new WeatherRenderer()
    const state = { ...preset('sea'), windDirection: 270, windSpeed: 8 }
    weather.update(state, 2, 'low', true)
    expect(weather.drift.value.x).toBeCloseTo(16)
    expect(weather.shadowSteps.value).toBe(0)
    weather.update({ ...state, windSpeed: 0 }, 4, 'high', true)
    expect(weather.drift.value.x).toBeCloseTo(16)
    expect(weather.steps.value).toBe(64)
    expect(weather.shadowSteps.value).toBeGreaterThan(0)
  })
})

it('継続的に遅いときだけ雲の解像度を下げ、設定変更後に復帰する', () => {
  const resolution = new CloudResolution()
  for (let i = 0; i < 6; i++) resolution.observe(52, false, true)
  expect(resolution.apply(0.8)).toBe(0.8)
  resolution.observe(25, false, false)
  resolution.observe(26, false, false)
  expect(resolution.apply(0.8)).toBe(0.8)
  resolution.observe(27, false, false)
  expect(resolution.apply(0.8)).toBeCloseTo(0.7)
  expect(resolution.apply(0.25)).toBe(0.25)
  resolution.reset()
  expect(resolution.apply(0.8)).toBe(0.8)
  expect(pixelRatio(390, 844, 'high', true, 3, 8192)).toBe(1.6)
  expect(pixelRatio(3840, 2160, 'high', false, 2, 8192)).toBeLessThan(1)
})
