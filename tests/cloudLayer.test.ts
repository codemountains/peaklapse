import { describe, expect, it } from 'vitest'
import { WeatherRenderer } from '../src/engine/clouds/WeatherRenderer'
import { preset, type PressureLevel } from '../src/weather'
import { estimateProfile } from '../src/weather/cloudLayer'
import { weatherField } from '../src/weather/spatial'

function estimateClouds(levels: PressureLevel[]) {
  return estimateProfile(levels, 'jma_msm', 3180)?.representative ?? null
}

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

it('同じ高度別の風と時刻で同じGPU入力を再現し、モックには変位を持ち込まない', () => {
  const weather = new WeatherRenderer()
  const west = { ...preset('sea'), windDirection: 270, windSpeed: 8 }
  const layers = estimateProfile(
    profile([90, 80, 0, 65, 70]),
    'jma_msm',
    3180,
    [0, 1, 2, 3, 4].map((i) => ({ x: i * 100, z: -50 * i })),
  )!
  const field = weatherField([
    {
      x: 0,
      z: 0,
      profile: layers,
      sample: {
        lat: 36.35,
        lon: 137.625,
        validAt: '2026-12-23T13:00Z',
        model: 'jma_msm',
        levels: layers.bands.map((b) => b.level),
        layer: null,
        precipitationMm: null,
        snowfallCm: null,
        shortwaveWm2: null,
      },
    },
  ])
  const snapshot = () => weather.volume.image.data!.slice()
  weather.update(layers.representative, 0.02, 'high', true, field, 1)
  const data = snapshot()
  const evolution = weather.evolution.value
  weather.update(west, 0.1, 'high', true)
  expect(weather.drift.value.x).toBeCloseTo(0.8)
  expect(snapshot()).not.toEqual(data)
  weather.update(layers.representative, 0.1, 'low', false, field, 1)
  expect(snapshot()).toEqual(data)
  expect(weather.evolution.value).toBe(evolution)
  expect(weather.drift.value.toArray()).toEqual([0, 0, 0])
  weather.dispose()
})
