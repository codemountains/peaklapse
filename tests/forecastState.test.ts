import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import msm from './fixtures/jma_msm.json'
import gfs from './fixtures/gfs.json'

const start = Date.parse(msm.hourly.time[0] + 'Z')
const request = vi.fn<typeof fetch>()
let state: typeof import('../src/stores/simulation').useSimulation.getState

beforeEach(async () => {
  // Each store owns its request controller and a per-model cache.
  vi.resetModules()
  vi.useFakeTimers()
  vi.setSystemTime(start)
  vi.stubGlobal('fetch', request.mockReset())
  state = (await import('../src/stores/simulation')).useSimulation.getState
})

afterEach(() => {
  vi.unstubAllGlobals()
  vi.useRealTimers()
})

describe('モデルと予報対象時刻の切り替え', () => {
  it('JSTの深夜をまたぎ、同じ時刻・視点でモデルを往復すると同じ雲層に戻る', async () => {
    request.mockResolvedValueOnce(Response.json(msm)).mockResolvedValueOnce(Response.json(gfs))
    await state().loadForecast('jma_msm')
    expect(state()).toMatchObject({ date: '2026-12-23', minutes: 22 * 60, mock: false })
    const initial = state().forecast.layer
    state().setView(1)
    const command = state().cameraCommand
    state().selectHour(2, true)
    expect(state()).toMatchObject({ date: '2026-12-24', minutes: 0, playing: true })
    const midnight = state().forecast
    expect(midnight.layer).not.toBeNull()
    expect(midnight.layer).not.toEqual(initial)

    await state().loadForecast('gfs')
    expect(state()).toMatchObject({
      date: '2026-12-24',
      minutes: 0,
      playing: false,
      forecast: { index: 2, model: 'gfs', series: { model: 'gfs' } },
    })
    expect(state().forecast.layer).not.toBeNull()
    expect(state().forecast.layer).not.toEqual(midnight.layer)
    await state().loadForecast('jma_msm')
    expect(request).toHaveBeenCalledTimes(2)
    expect(state().cameraCommand).toBe(command)
    expect(state().forecast).toEqual(midnight)
    state().selectHour(0)
    expect(state().forecast.layer).toEqual(initial)
    state().selectHour(23, true)
    expect(state()).toMatchObject({ date: '2026-12-24', minutes: 21 * 60, playing: false })
  })

  it('15分経過または明示更新で再取得し、正時を越えても対象日時を保つ', async () => {
    request.mockImplementation(() => Promise.resolve(Response.json(msm)))
    await state().loadForecast('jma_msm')
    state().selectHour(8)
    vi.setSystemTime(start + 15 * 60_000)
    await state().loadForecast('jma_msm')
    expect(state().forecast.series?.fetchedAt).toBe(Date.now())
    await state().loadForecast('jma_msm', true)
    expect(request).toHaveBeenCalledTimes(3)
    vi.setSystemTime(start + 3_600_000)
    const next = structuredClone(msm)
    next.hourly.time = next.hourly.time.map((_, i) =>
      new Date(Date.now() + i * 3_600_000).toISOString().slice(0, 16),
    )
    request.mockResolvedValueOnce(Response.json(next))
    await state().loadForecast('jma_msm')
    expect(state()).toMatchObject({
      date: '2026-12-24',
      minutes: 6 * 60,
      forecast: { startMs: Date.now(), index: 7, error: null },
    })
  })

  it('遅れて届く旧モデルの応答が新モデルを上書きしない', async () => {
    let finish!: (response: Response) => void
    request
      .mockReturnValueOnce(new Promise<Response>((resolve) => (finish = resolve)))
      .mockResolvedValueOnce(Response.json(gfs))
    const old = state().loadForecast('jma_msm')
    await state().loadForecast('gfs')
    expect(request.mock.calls[0][1]?.signal?.aborted).toBe(true)
    const latest = state().forecast
    expect(latest.series?.model).toBe('gfs')
    finish(Response.json(msm))
    await old
    expect(state().forecast).toBe(latest)
  })

  it('モックを開始すると取得を止め、予報の操作と分離する', async () => {
    request.mockResolvedValueOnce(Response.json(msm)).mockResolvedValueOnce(Response.json(gfs))
    const old = state().loadForecast('jma_msm')
    state().startMock()
    await old
    expect(request.mock.calls[0][1]?.signal?.aborted).toBe(true)
    state().selectHour(8, true)
    expect(state()).toMatchObject({ mock: true, date: '2026-10-10', minutes: 372, playing: false })
    await state().loadForecast('gfs')
    expect(state()).toMatchObject({ mock: false, date: '2026-12-23', minutes: 22 * 60 })
    expect(state().forecast.series?.model).toBe('gfs')
  })

  it('応答が15秒を超えたら中断を通知し、再取得できる', async () => {
    request
      .mockImplementationOnce(
        (_, init) =>
          new Promise<Response>((_, reject) => {
            init?.signal?.addEventListener('abort', () => reject(init.signal?.reason))
          }),
      )
      .mockResolvedValueOnce(Response.json(msm))
    const pending = state().loadForecast('jma_msm')
    await vi.advanceTimersByTimeAsync(15_000)
    await pending
    expect(state().forecast.error).toContain('タイムアウト')
    expect(state().forecast.layer).toBeNull()
    await state().loadForecast('jma_msm', true)
    expect(state().forecast.layer).not.toBeNull()
  })

  it('切替中と取得失敗時に前の雲を残さず、同じ時刻の再試行で復旧する', async () => {
    request
      .mockResolvedValueOnce(Response.json(msm))
      .mockResolvedValueOnce(new Response(null, { status: 503 }))
      .mockResolvedValueOnce(Response.json(gfs))
    await state().loadForecast('jma_msm')
    state().selectHour(8)
    expect(state().forecast.layer).not.toBeNull()
    const failure = state().loadForecast('gfs')
    expect(state().forecast).toMatchObject({ model: 'gfs', series: null, layer: null, error: null })
    await failure
    expect(state().mock).toBe(false)
    expect(state().forecast).toMatchObject({ series: null, layer: null, error: expect.any(String) })
    await state().loadForecast('gfs')
    expect(state().forecast).toMatchObject({ index: 8, series: { model: 'gfs' }, error: null })
    expect(state().forecast.layer).not.toBeNull()
  })

  it('雲量欠損の時刻では再生を止め、ほかの時刻に移動できる', async () => {
    const cover = msm.hourly.cloud_cover_700hPa.map((v, i) => (i === 1 ? null : v))
    request.mockResolvedValueOnce(
      Response.json({ ...msm, hourly: { ...msm.hourly, cloud_cover_700hPa: cover } }),
    )
    await state().loadForecast('jma_msm')
    state().selectHour(1, true)
    expect(state()).toMatchObject({ playing: false, forecast: { index: 1, layer: null, error: null } })
    state().selectHour(2, true)
    expect(state().playing).toBe(true)
    expect(state().forecast.layer).not.toBeNull()
  })
})
