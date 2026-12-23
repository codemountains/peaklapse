import { afterEach, describe, expect, it, vi } from 'vitest'
import { OpenMeteoWeatherProvider } from '../src/weather/openMeteo'
import { yari } from '../src/utils/geo'
import ifs from './fixtures/ecmwf_ifs.json'
import gfs from './fixtures/gfs.json'
import msm from './fixtures/jma_msm.json'

const start = Date.parse('2026-12-23T13:00Z')
const provider = new OpenMeteoWeatherProvider()
const signal = new AbortController().signal

function serve(body: unknown, status = 200) {
  const request = vi.fn<typeof fetch>().mockResolvedValue(Response.json(body, { status }))
  vi.stubGlobal('fetch', request)
  return request
}

afterEach(() => vi.unstubAllGlobals())

describe('槍ヶ岳の Open-Meteo 予報', () => {
  it.each([
    ['jma_msm', 'jma_msm', msm],
    ['gfs', 'gfs_global', gfs],
    ['ecmwf_ifs', 'ecmwf_ifs025', ifs],
  ] as const)(
    '%s のみで日付をまたぐ24時間を取得し、出所・対象時刻・原データを保持する',
    async (model, id, fixture) => {
      const request = serve(fixture)
      const before = Date.now()
      const forecast = await provider.load(model, start, signal)
      expect(request).toHaveBeenCalledTimes(1)
      const [url, options] = request.mock.calls[0]
      const { origin, pathname, searchParams } = new URL(String(url))
      expect(origin + pathname).toBe('https://api.open-meteo.com/v1/forecast')
      expect(options?.signal).toBe(signal)
      expect(Object.fromEntries(searchParams)).toMatchObject({
        latitude: String(yari.lat),
        longitude: String(yari.lon),
        models: id,
        start_hour: '2026-12-23T13:00',
        end_hour: '2026-12-24T12:00',
        timezone: 'GMT',
        wind_speed_unit: 'ms',
      })
      const { time, ...columns } = fixture.hourly
      expect(searchParams.get('hourly')?.split(',').sort()).toEqual(Object.keys(columns).sort())
      expect(forecast.raw).toEqual(fixture)
      expect(forecast.model).toBe(model)
      expect(forecast.fetchedAt).toBeGreaterThanOrEqual(before)
      expect(forecast.fetchedAt).toBeLessThanOrEqual(Date.now())
      expect(forecast.hours).toHaveLength(24)
      forecast.hours.forEach((hour, i) => {
        expect(hour).toMatchObject({
          ...yari,
          model,
          validAt: time[i] + ':00.000Z',
          precipitationMm: columns.precipitation[i],
          snowfallCm: columns.snowfall[i],
          shortwaveWm2: columns.shortwave_radiation[i],
          layer: null,
        })
        expect(hour.levels.map((level) => level.pressureHPa)).toEqual(
          model === 'ecmwf_ifs' ? [850, 700, 600, 500] : [850, 800, 700, 600, 500],
        )
        expect(hour.levels.find((level) => level.pressureHPa === 700)).toEqual({
          pressureHPa: 700,
          geopotentialHeightM: columns.geopotential_height_700hPa[i],
          cloudCoverPct: columns.cloud_cover_700hPa[i],
          relativeHumidityPct: columns.relative_humidity_700hPa[i],
          windFromDeg: columns.wind_direction_700hPa[i],
          windSpeedMs: columns.wind_speed_700hPa[i],
          temperatureC: columns.temperature_700hPa[i],
        })
      })
    },
  )

  it('IFS の未提供の 800 hPa と、一時的に欠損した 700 hPa を区別する', async () => {
    const hourly = { ...ifs.hourly, cloud_cover_700hPa: undefined }
    const request = serve({ ...ifs, hourly })
    const { hours } = await provider.load('ecmwf_ifs', start, signal)
    const fields = new URL(String(request.mock.calls[0][0])).searchParams.get('hourly')
    expect(fields).not.toContain('_800hPa')
    expect(fields).toContain('cloud_cover_700hPa')
    expect(hours[0].levels[1]).toMatchObject({ pressureHPa: 700, cloudCoverPct: null })
  })

  it('欠損した列と値を null として保持し、別モデルや別の時間の値で埋めない', async () => {
    const hourly = {
      ...msm.hourly,
      wind_speed_700hPa: undefined,
      cloud_cover_700hPa: [null, 0, ...msm.hourly.cloud_cover_700hPa.slice(2)],
      precipitation: undefined,
    }
    const request = serve({ ...msm, hourly })
    const { hours } = await provider.load('jma_msm', start, signal)
    expect(hours[0].levels[2]).toMatchObject({ cloudCoverPct: null, windSpeedMs: null })
    expect(hours[1].levels[2]).toMatchObject({ cloudCoverPct: 0, windSpeedMs: null })
    expect(hours[0].precipitationMm).toBeNull()
    expect(request).toHaveBeenCalledTimes(1)
  })

  it.each([
    ['応答の形式', { error: true }],
    ['UTC以外', { ...msm, utc_offset_seconds: 32400 }],
    ['時刻の欠落', { ...msm, hourly: { ...msm.hourly, time: msm.hourly.time.slice(1) } }],
    ['時刻の順序', { ...msm, hourly: { ...msm.hourly, time: [...msm.hourly.time].reverse() } }],
    ['単位', { ...msm, hourly_units: { ...msm.hourly_units, wind_speed_700hPa: 'km/h' } }],
    ['件数', { ...msm, hourly: { ...msm.hourly, cloud_cover_700hPa: [8] } }],
    ['数値型', { ...msm, hourly: { ...msm.hourly, cloud_cover_700hPa: Array(24).fill('0') } }],
  ])('%s が不正なときは表示用の予報を返さない', async (_, invalid) => {
    serve(invalid)
    await expect(provider.load('jma_msm', start, signal)).rejects.toThrow()
  })

  it('HTTP エラーで別のモデルを取得しない', async () => {
    const request = serve({ error: true }, 429)
    await expect(provider.load('jma_msm', start, signal)).rejects.toThrow('HTTP 429')
    expect(request).toHaveBeenCalledTimes(1)
  })

  it('取得完了前に中断された応答を採用しない', async () => {
    serve(gfs)
    const controller = new AbortController()
    const pending = provider.load('gfs', start, controller.signal)
    controller.abort()
    await expect(pending).rejects.toMatchObject({ name: 'AbortError' })
  })
})
