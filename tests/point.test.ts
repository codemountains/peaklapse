import { expect, it, vi } from 'vitest'
import { forecastFrame } from '../src/stores/forecast'
import { areas, peaks } from '../src/utils/geo'
import { estimateProfile } from '../src/weather/cloudLayer'
import { OpenMeteoWeatherProvider, pressureLevels } from '../src/weather/openMeteo'
import { hourlyWeather, pointWeather } from '../src/weather/point'
import { weatherAt, weatherField, type ForecastCell } from '../src/weather/spatial'
import fixture from './fixtures/phase2.json'

function column(x: number, from: number, temperatureC: number | null, height = 3000): ForecastCell {
  const levels = pressureLevels.map((pressureHPa, i) => ({
    pressureHPa,
    geopotentialHeightM: [1500, 2000, height, 4200, 5600][i],
    temperatureC: [12, 6, temperatureC, -8, -16][i],
    relativeHumidityPct: 80,
    cloudCoverPct: i === 2 ? 100 : 0,
    windFromDeg: from,
    windSpeedMs: 10,
  }))
  return {
    x,
    z: 0,
    profile: estimateProfile(levels, 'jma_msm', peaks[0].elevation),
    sample: {
      ...peaks[0],
      model: 'jma_msm',
      levels,
      validAt: '2026-12-23T13:00:00Z',
      precipitationMm: 2,
      snowfallCm: 0,
      shortwaveWm2: null,
      layer: null,
    },
  }
}

const point = { x: 0, z: 0, elevation: 3000 }

it('気圧面の実高度で気温を補間し、3Dと同じ重みで風ベクトル・雲量・降水量を求める', () => {
  const west = column(-10000, 350, -2)
  const east = column(10000, 10, 0, 4000)
  const field = weatherField([west, east])!
  const local = weatherAt(field, 0, 3000, 0)
  const result = pointWeather(field, point)
  expect(result.temperatureC).toBe(0.5) // average of -2°C and (6 + 0) / 2°C
  expect(result.windSpeedMs).toBeCloseTo(10 * Math.cos(Math.PI / 18))
  expect(result.windFromDeg).toBeCloseTo(0)
  expect(result.cloudCoverPct).toBe(75)
  expect(result.windSpeedMs).toBe(Math.hypot(local.windX, local.windZ))
  expect(result.cloudCoverPct).toBe(local.cover)
  expect(result.precipitationMm).toBe(local.precipitationMm)
  expect(pointWeather(field, { ...point, x: east.x }).temperatureC).toBe(3)
})

it('一部の値が欠けた場合はその項目だけ欠損とし、風が相殺された場合と区別する', () => {
  const west = column(-10000, 90, 0)
  const east = column(10000, 270, null)
  const field = weatherField([west, { ...east, sample: { ...east.sample, precipitationMm: null } }])
  expect(pointWeather(field, point)).toMatchObject({
    temperatureC: null,
    windSpeedMs: 0,
    windFromDeg: null,
    cloudCoverPct: 100,
    precipitationMm: null,
    snowfallCm: 0,
  })
  expect(pointWeather(field, { ...point, x: west.x }).temperatureC).toBe(0)
  expect(pointWeather(field, { ...point, elevation: 2000 }).temperatureC).toBe(6)
  expect(pointWeather(field, { ...point, elevation: 2500 }).temperatureC).toBeNull()
  expect(pointWeather(field, { ...point, elevation: 1000 }).temperatureC).toBeNull()
  expect(pointWeather(field, { ...point, elevation: 6000 }).temperatureC).toBeNull()
})

it('各正時でタイムラインと3Dの山頂値が一致し、欠損と快晴、分指定時の積算区間を区別する', async () => {
  const start = Date.parse(fixture.hourly.time[0] + 'Z')
  vi.stubGlobal('fetch', vi.fn().mockResolvedValueOnce(Response.json(fixture)))
  try {
    const series = await new OpenMeteoWeatherProvider().load(
      'jma_msm',
      start,
      new AbortController().signal,
    )
    const hourly = hourlyWeather(series, peaks[0])
    const at = (index: number) =>
      pointWeather(forecastFrame('jma_msm', start, index, series).forecast.field, peaks[0])
    expect(hourly).toHaveLength(24)
    hourly.forEach((value, i) => expect(value).toEqual(at(i)))
    expect(hourly[11].precipitationMm).toBe(0)
    expect(at(11 + 1 / 60).precipitationMm).toBe(6)
    expect(at(12.5)).toMatchObject({ precipitationMm: 4, snowfallCm: 2.8, cloudCoverPct: 25 })
    expect(Object.values(hourly[14]).every((value) => value === null)).toBe(true)
    expect(hourly[15].cloudCoverPct).toBe(0)
  } finally {
    vi.unstubAllGlobals()
  }
})

it('富士山を原点に左右の格子を補間し、代表雲層には富士山頂に近い気圧面を使う', async () => {
  const summit = areas.find((area) => area.id === 'fuji')!.peaks[0]
  const start = Date.parse(fixture.hourly.time[0] + 'Z')
  const rows = [-1, 1].map((side) => ({
    ...fixture,
    latitude: summit.lat,
    longitude: summit.lon + side * 0.05,
    hourly: { ...fixture.hourly, precipitation: Array(24).fill(2 + side) },
  }))
  vi.stubGlobal('fetch', vi.fn().mockResolvedValueOnce(Response.json(rows)))
  try {
    const series = await new OpenMeteoWeatherProvider().load(
      'jma_msm',
      start,
      new AbortController().signal,
      summit,
    )
    const { forecast } = forecastFrame('jma_msm', start, 0, series)
    expect(forecast.cells[0].x).toBeLessThan(0)
    expect(forecast.cells[1].x).toBeCloseTo(-forecast.cells[0].x)
    expect(forecast.layer?.pressureHPa).toBe(600)
    const atSummit = pointWeather(forecast.field, summit)
    expect(atSummit.precipitationMm).toBeCloseTo(2)
    expect(hourlyWeather(series, summit)[0]).toEqual(atSummit)
  } finally {
    vi.unstubAllGlobals()
  }
})
