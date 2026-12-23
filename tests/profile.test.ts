import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { useSimulation } from '../src/stores/simulation'
import { verticalSample } from '../src/weather/cloudLayer'
import fixture from './fixtures/phase2.json'

const state = useSimulation.getState

beforeEach(async () => {
  vi.useFakeTimers()
  vi.setSystemTime(new Date(fixture.hourly.time[0] + 'Z'))
  vi.stubGlobal('fetch', vi.fn().mockResolvedValueOnce(Response.json(fixture)))
  await state().loadForecast('jma_msm', true)
  expect(state().forecast.series?.hours).toHaveLength(24)
})

afterEach(() => {
  useSimulation.setState(useSimulation.getInitialState(), true)
  vi.unstubAllGlobals()
  vi.useRealTimers()
})

function at(index: number, play = false) {
  state().selectHour(index, play)
  return state().forecast
}

it('雲海から多層雲になっても山頂付近の晴れ間と気圧面ごとの湿度を保つ', () => {
  const sea = at(10).profile!
  expect(sea.layers).toHaveLength(1)
  expect(sea.layers[0].top).toBeLessThan(3180)

  const profile = at(11).profile!
  expect(profile.layers).toHaveLength(2)
  const [, low, gap, high] = profile.bands
  expect(verticalSample(profile, low.height)).toMatchObject({ cover: 99, humidity: 100 })
  expect(verticalSample(profile, 3180).cover).toBe(0)
  expect(verticalSample(profile, high.height)).toMatchObject({ cover: 95, humidity: 98 })
  const between = verticalSample(profile, (gap.height + high.height) / 2)
  expect(between.humidity).toBeCloseTo((46 + 98) / 2)
  expect(between.cover).toBeCloseTo(95 / 2)
  // Wind at the camera follows both levels. A clear layer contributes no
  // accumulated displacement to the cloud bank immediately above it.
  expect(between.windX).toBeCloseTo((gap.wind.x + high.wind.x) / 2)
  expect(between.windZ).toBeCloseTo((gap.wind.z + high.wind.z) / 2)
  expect(between.x).toBeCloseTo(high.driftX)
  expect(between.z).toBeCloseTo(high.driftZ)
  expect(verticalSample(profile, profile.top + 1).cover).toBe(0)
})

it('350°から10°への補間は北を通り、雲の移動量は高度ごとの風を積分する', () => {
  const start = at(10).profile!
  const half = at(10.5).profile!
  const end = at(11).profile!
  const cosine = Math.cos(Math.PI / 18)
  for (const [i, speed] of [4, 6].entries()) {
    expect(half.bands[i].level.windFromDeg).toBeCloseTo(0)
    expect(half.bands[i].level.windSpeedMs).toBeCloseTo(speed * cosine)
    // The two east-west components cancel over the hour. A half-hour still has eastward drift.
    expect(half.bands[i].driftX).toBeGreaterThan(start.bands[i].driftX)
    expect(end.bands[i].driftX).toBeCloseTo(start.bands[i].driftX)
    expect(end.bands[i].driftZ - start.bands[i].driftZ).toBeCloseTo(30 * speed * cosine)
  }
  // At 600 hPa the southwesterly wind moves clouds east and north.
  expect(end.bands[3].driftX).toBeGreaterThan(start.bands[3].driftX)
  expect(end.bands[3].driftZ).toBeLessThan(start.bands[3].driftZ)
})

it('雨と雪は対象時刻を含む直前1時間の合計を使い、気象の瞬時値とは分けて扱う', () => {
  const rain = { precipitationMm: 6, snowfallCm: 0 }
  const snow = { precipitationMm: 4, snowfallCm: 2.8 }
  expect(at(11).sample).toMatchObject({ precipitationMm: 0, snowfallCm: 0 })
  expect(at(11 + 1 / 60).sample).toMatchObject(rain)
  expect(at(12).sample).toMatchObject(rain)
  const middle = at(12.5).sample!
  expect(middle).toMatchObject(snow)
  expect(middle.levels[2]).toMatchObject({ cloudCoverPct: 25, temperatureC: 0.5 })
  expect(at(13).sample).toMatchObject(snow)
})

it('雲量欠損の両側では補間を止め、次の有効時刻の晴天を区別する', () => {
  expect(at(13).profile).not.toBeNull()
  for (const index of [13 + 1 / 60, 14, 15 - 1 / 60]) {
    const frame = at(index, true)
    expect(frame.sample?.levels[2].cloudCoverPct).toBeNull()
    expect(frame.profile).toBeNull()
    expect(state().playing).toBe(false)
  }
  expect(at(15).profile).toMatchObject({ layers: [], peakCover: 0 })
})

it('分単位の連続再生と直接指定で日時・補間値・高度別の雲配置が一致する', () => {
  const direct = at(11 + 17 / 60)
  expect(direct.sample?.validAt).toBe('2026-12-24T00:17:00.000Z')
  at(10, true)
  for (let i = 0; i < 77; i++) at(state().forecast.index + 1 / 60, true)
  expect(state()).toMatchObject({ playing: true, date: '2026-12-24', minutes: 9 * 60 + 17 })
  expect(state().forecast.profile).toEqual(direct.profile)
  expect(state().forecast.sample).toEqual(direct.sample)
  expect(state().forecast.series?.raw).toEqual(fixture)
})
