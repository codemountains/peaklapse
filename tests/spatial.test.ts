import { DataUtils } from 'three/webgpu'
import { expect, it } from 'vitest'
import { WeatherRenderer } from '../src/engine/clouds/WeatherRenderer'
import { defaultArea, worldToGeo } from '../src/utils/geo'
import { preset } from '../src/weather'
import { pressureLevels, type ForecastSeries } from '../src/weather/openMeteo'
import { cellAt, weatherAt, weatherField } from '../src/weather/spatial'

function cell(x: number, z: number, cover: number | null, from = 270, height = 3000) {
  const { lat, lon } = worldToGeo(x, 0, z)
  const hours: ForecastSeries['hours'] = [0, 1].map((hour) => ({
    lat,
    lon,
    model: 'jma_msm',
    validAt: `2026-12-23T0${hour}:00:00Z`,
    layer: null,
    precipitationMm: cover === null ? null : cover / 10,
    snowfallCm: 0,
    shortwaveWm2: null,
    levels: pressureLevels.map((pressureHPa, i) => ({
      pressureHPa,
      geopotentialHeightM: [1500, 2000, height, 4200, 5600][i],
      relativeHumidityPct: 90,
      temperatureC: 0,
      cloudCoverPct: i === 2 ? cover : 0,
      windFromDeg: from,
      windSpeedMs: 10,
    })),
  }))
  return cellAt({ origin: defaultArea.peaks[0], hours, model: 'jma_msm', raw: null, fetchedAt: 0 }, 1)
}

it('実座標を地形の東+X・北−Zに配置し、気圧面ごとの海抜高度から水平補間する', () => {
  const nw = cell(-10000, -10000, 100, 350)
  const ne = cell(10000, -10000, 100, 10, 4000)
  const sw = cell(-10000, 10000, 0, 350)
  const se = cell(10000, 10000, 0, 10)
  expect(nw.x).toBeCloseTo(-10000)
  expect(nw.z).toBeCloseTo(-10000)
  const field = weatherField([se, nw, sw, ne])!
  // At 3000m the NE column is halfway between the dry 800 and cloudy 700 hPa levels.
  expect(weatherAt(field, ne.x, 3000, ne.z).cover).toBeCloseTo(50)
  expect(weatherAt(field, ne.x, 4000, ne.z).cover).toBeCloseTo(100)
  const middle = weatherAt(field, 0, 3000, 0)
  expect(middle.cover).toBeCloseTo(37.5)
  expect(middle.precipitationMm).toBeCloseTo(5)
  expect(middle.windX).toBeCloseTo(0)
  expect(middle.windZ).toBeCloseTo(10 * Math.cos(Math.PI / 18))
})

it('不等間隔の格子の境界で連続し、範囲の外では反対端の値を混ぜない', () => {
  const field = weatherField([cell(-30000, 0, 100), cell(0, 0, 40), cell(20000, 0, 0)])!
  const at = (x: number) => weatherAt(field, x, 3000, 0).cover
  expect(at(-15000)).toBeCloseTo(70)
  expect(at(10000)).toBeCloseTo(20)
  expect(at(-0.01)).toBeCloseTo(at(0.01), 3)
  expect(at(-1e6)).toBe(100)
  expect(at(1e6)).toBe(0)
  expect(weatherAt(field, 0, 3000, 1e6).cover).toBe(40)
  expect(weatherAt(field, 0, 7500, 0).cover).toBe(0)
})

it('欠損した列や行を飛ばし、有効な1格子と全域欠損を区別する', () => {
  const hole = cell(0, 0, null)
  const west = cell(-10000, 0, 80)
  const east = cell(10000, 0, 20)
  const row = weatherField([hole, west, east])!
  expect(row.count).toBe(2)
  expect(weatherAt(row, 0, 3000, 0).cover).toBeCloseTo(50)
  const col = weatherField([cell(0, -10000, 100), hole, cell(0, 10000, 0)])!
  expect(weatherAt(col, 0, 3000, 0).cover).toBeCloseTo(50)
  expect(weatherAt(weatherField([west, hole])!, 1e6, 3000, -1e6).cover).toBe(80)
  expect(weatherField([hole])).toBeNull()
})

it('降水量が欠けた格子を無降水とみなさず、周囲の雲と風は補間する', () => {
  const wet = cell(-10000, 0, 80)
  const other = cell(10000, 0, 20, 90)
  const field = weatherField([wet, { ...other, sample: { ...other.sample, precipitationMm: null } }])!
  expect(weatherAt(field, wet.x, 3000, 0).precipitationMm).toBe(8)
  const middle = weatherAt(field, 0, 3000, 0)
  expect(middle.precipitationMm).toBeNull()
  expect(middle.snowfallCm).toBe(0)
  expect(middle.windX).toBeCloseTo(0)
  expect(middle.cover).toBeCloseTo(50)
})

it('移動量と雲量を各格子の位置でGPUへ渡し、時刻や画質を変えてもメモリを再利用する', () => {
  const renderer = new WeatherRenderer()
  const weather = preset('clear')
  const field = weatherField([cell(-30000, 0, 100), cell(0, 0, 50, 90), cell(20000, 0, 0)])!
  renderer.update(weather, 0, 'high', true, field, 1)
  const { data, width, height } = renderer.volume.image
  const read = (x: number) => {
    const u = renderer.origin.value.x + x * renderer.scale.value.x
    const row = Math.round(u * height - 0.5)
    const index = Math.floor(((3000 - field.base) / (field.top - field.base)) * width)
    const start = (width * row + index) * 4
    return Array.from(data!.slice(start, start + 4), DataUtils.fromHalfFloat)
  }
  expect(read(-30000)[0]).toBe(1)
  expect(read(-30000)[2]).toBeCloseTo(300)
  expect(read(0)[0]).toBe(0.5)
  expect(read(0)[2] / read(0)[0]).toBeCloseTo(-300)
  expect(read(20000)[0]).toBe(0)
  expect(renderer.lower.value).toBeGreaterThan(field.base)
  expect(renderer.upper.value).toBeLessThan(field.top)
  const version = renderer.volume.version
  renderer.update(weather, 0.05, 'low', false, field, 1)
  expect(renderer.volume.version).toBe(version)
  renderer.update(weather, 0, 'low', false, weatherField([cell(0, 0, 0)]), 2)
  expect(renderer.volume.image.data).toBe(data)
  expect(data!.byteLength).toBe(189 * 1024)
  expect(renderer.coverage.value).toBe(0)
  expect(read(0)[0]).toBe(0)
  renderer.dispose()
})
