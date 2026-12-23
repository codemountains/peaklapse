import { afterEach, describe, expect, it, vi } from 'vitest'
import { OpenMeteoWeatherProvider } from '../src/weather/openMeteo'
import { yari } from '../src/utils/geo'
import { extendForecast } from './fixtures/forecast'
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
    '%s 単独で複数日を要求し、短い応答の出所・対象時刻・原データを保持する',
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
        cell_selection: 'nearest',
        models: id,
        start_hour: '2026-12-23T13:00',
        end_hour: model === 'jma_msm' ? '2026-12-27T12:00' : '2026-12-30T12:00',
        timezone: 'GMT',
        wind_speed_unit: 'ms',
      })
      const lat = searchParams.get('latitude')!.split(',').map(Number)
      const lon = searchParams.get('longitude')!.split(',').map(Number)
      const width = model === 'jma_msm' ? 5 : 3
      const latStep = model === 'jma_msm' ? 0.1 : 0.25
      const lonStep = model === 'jma_msm' ? 0.125 : 0.25
      expect(forecast.requested).toBe(width * width)
      expect(lat).toHaveLength(forecast.requested)
      expect(lon).toHaveLength(forecast.requested)
      expect(searchParams.get('elevation')!.split(',')).toEqual(Array(forecast.requested).fill('nan'))
      expect([lat[0], lon[0]]).toEqual([yari.lat, yari.lon])
      const positions = new Set(lat.map((y, i) => `${y.toFixed(6)},${lon[i].toFixed(6)}`))
      const radius = Math.floor(width / 2)
      for (let y = -radius; y <= radius; y++) {
        for (let x = -radius; x <= radius; x++) {
          expect(
            positions.has(
              `${(yari.lat + y * latStep).toFixed(6)},${(yari.lon + x * lonStep).toFixed(6)}`,
            ),
          ).toBe(true)
        }
      }
      expect(forecast.cells).toHaveLength(1)
      expect(forecast.cells[0].hours).toBe(forecast.hours)
      const { time, ...columns } = fixture.hourly
      expect(searchParams.get('hourly')?.split(',').sort()).toEqual(Object.keys(columns).sort())
      expect(forecast.raw).toEqual(fixture)
      expect(forecast.model).toBe(model)
      expect(forecast.fetchedAt).toBeGreaterThanOrEqual(before)
      expect(forecast.fetchedAt).toBeLessThanOrEqual(Date.now())
      expect(forecast.hours).toHaveLength(24)
      forecast.hours.forEach((hour, i) => {
        expect(hour).toMatchObject({
          lat: fixture.latitude,
          lon: fixture.longitude,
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

  it('応答の実座標で同じ格子を1つに整理し、中心の予報を保持する', async () => {
    const east = { ...msm, longitude: 137.75, location_id: 2 }
    const missing = { ...msm, latitude: 36.25, hourly: { ...msm.hourly, cloud_cover_700hPa: undefined } }
    serve([msm, { ...msm, location_id: 1 }, east, null, missing])
    const region = await provider.load('jma_msm', start, signal)
    expect(region.requested).toBe(25)
    expect(region.cells).toHaveLength(3)
    expect(region.missing).toBe(21)
    expect(region.raw).toEqual(msm)
    expect(region.raw).toBe(region.cells[0].raw)
    expect(region.hours).toBe(region.cells[0].hours)
    expect(region.cells[1].hours[23]).toMatchObject({ lat: 36.35, lon: 137.75 })
    expect(region.cells[2].hours[0].levels[2].cloudCoverPct).toBeNull()
    for (const cell of region.cells) expect(cell.fetchedAt).toBe(region.fetchedAt)
  })

  it('GFS の経度が不等間隔でも1リクエストで9格子を取得する', async () => {
    const rows = [36.14058, 36.374878, 36.609177].flatMap((latitude) =>
      [137.34375, 137.69531, 137.92969].map((longitude) => ({ ...gfs, latitude, longitude })),
    )
    const request = serve([gfs, ...rows.slice(0, 4), ...rows.slice(5)])
    const { cells } = await provider.load('gfs', start, signal)
    expect(request).toHaveBeenCalledTimes(1)
    expect(cells).toHaveLength(9)
    expect(cells.map((c) => c.hours[0].lon).slice(1, 4)).toEqual([137.34375, 137.69531, 137.92969])
  })

  it.each([
    ['空配列', []],
    ['格子間の件数のずれ', [msm, { ...extendForecast(msm, 23), longitude: 137.75 }]],
    ['要求数超過', Array(26).fill(msm)],
    ['中心地点の欠落', [null, msm]],
    ['中心地点の取り違え', [{ ...msm, location_id: 1 }]],
    ['不明な座標', [msm, { ...msm, longitude: null }]],
    ['範囲外の緯度', [msm, { ...msm, latitude: 37 }]],
    ['範囲外の経度', [msm, { ...msm, longitude: 138 }]],
    [
      '時刻のずれ',
      [
        msm,
        { ...msm, latitude: 36.25, hourly: { ...msm.hourly, time: [...msm.hourly.time].reverse() } },
      ],
    ],
  ])('複数地点の%sを検出する', async (_, invalid) => {
    serve(invalid)
    await expect(provider.load('jma_msm', start, signal)).rejects.toThrow()
  })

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
    ['0件', extendForecast(msm, 0)],
    ['要求期間超過', extendForecast(msm, 97)],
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

describe('ステージングでの予報取得', () => {
  const staging = new OpenMeteoWeatherProvider(true)

  it('同じホストの API を使い、キャッシュが保持する取得時刻を各格子に引き継ぐ', async () => {
    const fetchedAt = start + 60_000
    vi.useFakeTimers()
    try {
      vi.setSystemTime(start + 40 * 60_000)
      const request = vi.fn<typeof fetch>().mockResolvedValue(
        Response.json([msm, { ...msm, longitude: 137.75 }], {
          headers: { 'X-Forecast-Fetched-At': String(fetchedAt) },
        }),
      )
      vi.stubGlobal('fetch', request)
      const result = await staging.load('jma_msm', start, signal)
      expect(request.mock.calls[0][0]).toBe('/api/forecast?area=yari&model=jma_msm')
      expect(result.fetchedAt).toBe(fetchedAt)
      expect(result.cells.map((cell) => cell.fetchedAt)).toEqual([fetchedAt, fetchedAt])
    } finally {
      vi.useRealTimers()
    }
  })

  it('古いキャッシュを現在の予報として扱わない', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn().mockResolvedValue(
        Response.json(msm, {
          headers: { 'X-Forecast-Fetched-At': String(start - 1) },
        }),
      ),
    )
    await expect(staging.load('jma_msm', start, signal)).rejects.toThrow('対象期間')
  })

  it.each([
    [403, '認証'],
    [429, '利用上限'],
  ] as const)('HTTP %s で再確認方法を伝える', async (status, message) => {
    const request = serve({}, status)
    await expect(staging.load('gfs', start, signal)).rejects.toThrow(message)
    expect(request).toHaveBeenCalledTimes(1)
  })
})
