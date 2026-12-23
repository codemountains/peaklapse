import { expect, it } from 'vitest'
import { Precipitation } from '../src/engine/atmosphere/Precipitation'
import msm from './fixtures/jma_msm.json'
import gfs from './fixtures/gfs.json'

function sample(fx: Precipitation, total: number | null, snow: number | null) {
  fx.update(total, snow, 12, 4200, 4, -6)
  return { rain: fx.rain.value, snow: fx.snow.value, extinction: fx.extinction.value }
}

it('保存した降水と降雪から雪・雨・混在を分け、降雪分を雨に重複計上しない', () => {
  const fx = new Precipitation()
  const from = (data: typeof msm.hourly, i: number) =>
    sample(fx, data.precipitation[i], data.snowfall[i])
  const snow = from(msm.hourly, 0)
  expect(snow.rain).toBe(0)
  expect(snow.snow).toBeGreaterThan(0)
  const mixed = from(gfs.hourly, 3)
  const rain = from(gfs.hourly, 7)
  expect(mixed.snow).toBeGreaterThan(0)
  expect(rain.snow).toBe(0)
  expect(rain.rain).toBeGreaterThan(0)
  expect(mixed.rain).toBeCloseTo(rain.rain)
  expect(mixed.extinction).toBeGreaterThan(rain.extinction)
  expect(from(msm.hourly, 0)).toEqual(snow)
})

it('雪が未取得なら雨と断定せず、総量相当の霞みのみを描画する', () => {
  const sampleUnknown = sample(new Precipitation(), 4, null)
  expect(sampleUnknown).toMatchObject({ rain: 0, snow: 0 })
  expect(sampleUnknown.extinction).toBeGreaterThan(0)
  const snowOnly = sample(new Precipitation(), null, 1)
  expect(snowOnly.snow).toBeGreaterThan(0)
  expect(snowOnly.rain).toBe(0)
})

it('無降水・無効値・モックへの切り替えで雨雪や消散を残さない', () => {
  const fx = new Precipitation()
  sample(fx, 15, 3)
  const none = { rain: 0, snow: 0, extinction: 0 }
  expect(sample(fx, 0, 0)).toEqual(none)
  expect(sample(fx, -1, NaN)).toEqual(none)
  expect(sample(fx, null, null)).toEqual(none)
})
