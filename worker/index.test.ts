import { exports } from 'cloudflare:workers'
import { abortAllDurableObjects, reset, runInDurableObject } from 'cloudflare:test'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { forecastQuery, HOUR } from '../src/weather/forecastApi'
import msm from '../tests/fixtures/jma_msm.json'

const start = Date.parse(msm.hourly.time[0] + 'Z')
const request = (query = 'area=yari&model=jma_msm') =>
  exports.default.fetch('https://example.invalid/api/forecast?' + query)
const upstream = vi.fn<typeof fetch>()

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

  it('同じ時間の同時要求と再確認で元の取得時刻と応答を共有し、正時に取り直す', async () => {
    upstream.mockImplementation(async () => Response.json(msm))
    const [a, b] = await Promise.all([request(), request()])
    expect(a.status).toBe(200)
    expect(await a.json()).toEqual(msm)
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
    const time = msm.hourly.time.map((_, i) =>
      new Date(start + (i + 1) * HOUR).toISOString().slice(0, 16),
    )
    upstream.mockImplementationOnce(async () =>
      Response.json({ ...msm, hourly: { ...msm.hourly, time } }),
    )
    const next = await request()
    expect(next.status).toBe(200)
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

  it('3モデルの24時間分は1山域あたり136.5コール相当', () => {
    const values = (['jma_msm', 'gfs', 'ecmwf_ifs'] as const).map(
      (model) => forecastQuery(model, start, { lat: 36, lon: 138 }).tenths,
    )
    expect(values).toEqual([825, 297, 243])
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
