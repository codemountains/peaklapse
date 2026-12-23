import { exports } from 'cloudflare:workers'
import { abortAllDurableObjects, reset, runInDurableObject } from 'cloudflare:test'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { forecastQuery, HOUR } from '../src/weather/forecastApi'
import { extendForecast } from '../tests/fixtures/forecast'
import gfs from '../tests/fixtures/gfs.json'
import msm from '../tests/fixtures/jma_msm.json'

const start = Date.parse(msm.hourly.time[0] + 'Z')
const request = (query = 'area=yari&model=jma_msm') =>
  exports.default.fetch('https://example.invalid/api/forecast?' + query)
const upstream = vi.fn<typeof fetch>()

// Exercise storage and RPC with the full 25-location payload.
function msmRegion(startMs: number, validHours: number) {
  const row = extendForecast(msm, 96, startMs, validHours)
  const { params } = forecastQuery('jma_msm', startMs, { lat: msm.latitude, lon: msm.longitude })
  const longitudes = params.get('longitude')!.split(',').map(Number)
  return params
    .get('latitude')!
    .split(',')
    .map((lat, i) => ({
      ...row,
      location_id: i,
      latitude: Number(lat),
      longitude: longitudes[i],
    }))
}

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'] })
  vi.setSystemTime(start + 60_000)
  vi.stubGlobal('fetch', upstream.mockReset())
})
afterEach(() => {
  vi.unstubAllGlobals()
  vi.useRealTimers()
  return reset()
})

describe('ステージングの予報 API', () => {
  it('許可した山域とモデルだけを受け付け、自由な URL や格子の指定を拒否する', async () => {
    for (const query of [
      'area=other&model=gfs',
      'area=yari&model=constructor',
      'area=yari&model=gfs&latitude=0',
      'model=gfs&model=gfs',
    ]) {
      expect((await request(query)).status).toBe(400)
    }
    expect(upstream).not.toHaveBeenCalled()
  })

  it('同じ正時の旧24時間キャッシュがあってもGFSを7日分取得し、再確認で共有する', async () => {
    const cache = exports.ForecastCache.getByName('yari:gfs')
    await runInDurableObject(cache, (_instance, state) => {
      state.storage.kv.put('forecast', { start, fetchedAt: start, json: JSON.stringify(gfs) })
    })
    const week = extendForecast(gfs)
    upstream.mockImplementationOnce(async () => Response.json(week))
    const query = 'area=yari&model=gfs'
    expect(await (await request(query)).json()).toEqual(week)
    await abortAllDurableObjects()
    expect(await (await request(query)).json()).toEqual(week)
    expect(upstream).toHaveBeenCalledTimes(1)
  })

  it('末尾が欠損したMSMも同時要求と再確認で共有し、正時に取り直す', async () => {
    const first = msmRegion(start, 42)
    upstream.mockImplementation(async () => Response.json(first))
    const [a, b] = await Promise.all([request(), request()])
    expect(a.status).toBe(200)
    expect(await a.text()).toBe(JSON.stringify(first))
    expect(b.headers.get('X-Forecast-Fetched-At')).toBe(String(start + 60_000))
    expect(a.headers.get('Cache-Control')).toBe('no-store')
    vi.setSystemTime(start + HOUR - 1)
    await abortAllDurableObjects()
    const again = await request()
    expect(again.headers.get('X-Forecast-Fetched-At')).toBe(b.headers.get('X-Forecast-Fetched-At'))
    expect(upstream).toHaveBeenCalledTimes(1)
    const url = new URL(String(upstream.mock.calls[0][0]))
    expect(url.hostname).toBe('api.open-meteo.com')
    expect(url.searchParams.get('latitude')?.split(',')).toHaveLength(25)
    vi.setSystemTime(start + HOUR)
    // An old forecast from the upstream must not be served for the new period.
    expect((await request()).status).toBe(502)
    const refreshed = msmRegion(start + HOUR, 41)
    upstream.mockImplementationOnce(async () => Response.json(refreshed))
    const next = await request()
    expect(next.status).toBe(200)
    expect(await next.text()).toBe(JSON.stringify(refreshed))
    expect(next.headers.get('X-Forecast-Fetched-At')).toBe(String(start + HOUR))
    expect(upstream).toHaveBeenCalledTimes(3)
  })

  it('山域とモデルを分離し、障害は保存しない', async () => {
    upstream.mockImplementationOnce(async () => new Response(null, { status: 503 }))
    upstream.mockImplementationOnce(async () => Response.json(msm))
    upstream.mockImplementationOnce(async () => new Response(null, { status: 429 }))
    upstream.mockImplementationOnce(async () => new Response(null, { status: 502 }))
    expect((await request()).status).toBe(502)
    expect((await request()).status).toBe(200)
    expect((await request('area=fuji&model=jma_msm')).status).toBe(429)
    expect((await request('area=yari&model=gfs')).status).toBe(502)
    expect((await request()).status).toBe(200)
    expect(upstream).toHaveBeenCalledTimes(4)
  })

  it('送信前に利用量を確保し、上限に達しても有効なキャッシュを参照できる', async () => {
    upstream.mockImplementationOnce(async () => Response.json(msm))
    expect((await request()).status).toBe(200)
    const budget = exports.ForecastBudget.getByName('open-meteo')
    await runInDurableObject(budget, (_instance, state) => {
      const day = 24 * HOUR
      const period = Math.floor(Date.now() / day)
      expect(state.storage.kv.get(String(day))).toEqual({ period, total: 825 })
      state.storage.kv.put(String(day), { period, total: 80_000 })
    })
    expect((await request('area=yari&model=gfs')).status).toBe(429)
    expect((await request()).status).toBe(200)
    expect(upstream).toHaveBeenCalledTimes(1)
    vi.setSystemTime(start + 24 * HOUR)
    expect(await budget.reserve(825)).toBe(true)
  })

  it('最大7日分の3モデルは1山域あたり136.5コール相当', () => {
    const queries = (['jma_msm', 'gfs', 'ecmwf_ifs'] as const).map((model) =>
      forecastQuery(model, start, { lat: 36, lon: 138 }),
    )
    expect(queries.map(({ params }) => params.get('end_hour'))).toEqual([
      '2026-12-27T12:00',
      '2026-12-30T12:00',
      '2026-12-30T12:00',
    ])
    expect(queries.map(({ tenths }) => tenths)).toEqual([825, 297, 243])
  })

  it('監視用の固定イベントだけを受け取る', async () => {
    const post = (event: string) =>
      exports.default.fetch('https://example.invalid/api/events', {
        method: 'POST',
        headers: { 'X-Peaklapse-Event': event },
      })
    expect((await post('render-error')).status).toBe(204)
    expect((await post('unexpected')).status).toBe(400)
  })
})
