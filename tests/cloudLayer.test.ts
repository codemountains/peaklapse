import { describe, expect, it } from 'vitest'
import { WeatherRenderer } from '../src/engine/clouds/WeatherRenderer'
import { preset, type PressureLevel } from '../src/weather'
import { estimateClouds } from '../src/weather/cloudLayer'

function profile(cover: number[]): PressureLevel[] {
  return [850, 800, 700, 600, 500].map((pressureHPa, i) => ({
    pressureHPa,
    geopotentialHeightM: [1500, 2000, 3000, 4200, 5600][i],
    cloudCoverPct: cover[i],
    windFromDeg: 180 + i * 10,
    windSpeedMs: 5 + i * 2,
    relativeHumidityPct: null,
    temperatureC: null,
  }))
}

describe('槍ヶ岳付近の代表雲層', () => {
  it('山頂に近い層を選び、晴れ間を隔てた上層雲をつなげない', () => {
    const levels = profile([0, 95, 70, 2, 100]).reverse()
    const original = structuredClone(levels)
    expect(estimateClouds(levels)).toEqual({
      pressureHPa: 700,
      sampleHeightM: 3000,
      base: 1750,
      top: 3600,
      coverage: 70,
      windDirection: 200,
      windSpeed: 9,
      density: 1,
    })
    expect(levels).toEqual(original)
  })

  it('気圧面の海抜高度と両端の格子間隔から上下端を見積もる', () => {
    const low = profile([80, 40, 0, 0, 0])
    low[2] = { ...low[2], geopotentialHeightM: 3200 }
    expect(estimateClouds(low)).toMatchObject({ base: 1250, top: 2600, windSpeed: 7 })
    expect(estimateClouds(profile([0, 0, 0, 0, 10]))).toMatchObject({
      base: 4900,
      top: 6300,
      coverage: 10,
      windSpeed: 13,
    })
  })

  it('全気圧面の雲量が0%のときだけ晴天として扱う', () => {
    const clear = profile([0, 0, 0, 0, 0])
    expect(estimateClouds(clear)).toMatchObject({ coverage: 0, windSpeed: 9 })
    expect(estimateClouds(clear.slice(1))).toBeNull()
    clear[4] = { ...clear[4], cloudCoverPct: null }
    expect(estimateClouds(clear)).toBeNull()
  })

  it('山頂高度を挟むデータがないときは外挿しない', () => {
    const levels = profile([20, 50, 70, 60, 40])
    expect(
      estimateClouds(levels.map((level, i) => ({ ...level, geopotentialHeightM: 3300 + i * 500 }))),
    ).toBeNull()
    expect(
      estimateClouds(levels.map((level, i) => ({ ...level, geopotentialHeightM: 1100 + i * 500 }))),
    ).toBeNull()
  })

  it.each([
    { cloudCoverPct: NaN },
    { cloudCoverPct: -1 },
    { cloudCoverPct: 102 },
    { geopotentialHeightM: null },
    { geopotentialHeightM: 2000 },
    { windFromDeg: null },
    { windSpeedMs: -1 },
    { windSpeedMs: null },
  ])('不明な高度・雲量・代表風を推測しない %j', (missing) => {
    const levels = profile([0, 0, 90, 0, 0])
    levels[2] = { ...levels[2], ...missing }
    expect(estimateClouds(levels)).toBeNull()
  })
})

it('比較時の雲はモデル変更・時刻移動・待機の順序によらず再現できる', () => {
  const weather = new WeatherRenderer()
  const west = { ...preset('sea'), windDirection: 270, windSpeed: 8 }
  const north = { ...west, windDirection: 0, windSpeed: 5 }
  const snapshot = () => [...weather.drift.value.toArray(), weather.evolution.value]
  weather.update(west, 0.02, 'high', true, 3600)
  expect(weather.drift.value.x).toBeCloseTo(8 * 3600)
  const first = snapshot()
  weather.update(north, 0.01, 'low', false, 3600)
  expect(weather.drift.value.z).toBeCloseTo(5 * 3600)
  weather.update(west, 0.01, 'high', true, 7200)
  weather.update(west, 0.1, 'high', true, 3600)
  expect(snapshot()).toEqual(first)
  weather.update(west, 0.1, 'high', true)
  expect(weather.drift.value.x).toBeCloseTo(0.8)
  weather.update(west, 0.1, 'high', true, 3600)
  expect(snapshot()).toEqual(first)
  weather.update(west, 0.1, 'high', true, 0)
  expect(snapshot()).toEqual([0, 0, 0, 0])
  weather.update(north, 0.1, 'high', true, 0)
  expect(snapshot()).toEqual([0, 0, 0, 0])
})
