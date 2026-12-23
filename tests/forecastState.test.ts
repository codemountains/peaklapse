import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { areas, defaultArea } from '../src/utils/geo'
import { HOUR, parseRegion } from '../src/weather/forecastApi'
import { forecastFrame, lastValidHour } from '../src/stores/forecast'
import { extendForecast } from './fixtures/forecast'
import msm from './fixtures/jma_msm.json'
import gfs from './fixtures/gfs.json'
import ifs from './fixtures/ecmwf_ifs.json'

const start = Date.parse(msm.hourly.time[0] + 'Z')
const fuji = areas.find((area) => area.id === 'fuji')!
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

describe('モデル別の3D予報期限', () => {
  const origin = defaultArea.peaks[0]

  it.each([
    ['jma_msm', extendForecast(msm, 96, start, 64), 63],
    ['gfs', extendForecast(gfs), 167],
    ['ecmwf_ifs', extendForecast(ifs), 167],
    ['ecmwf_ifs', extendForecast(ifs, 145), 144],
  ] as const)('%s の最終正時とその1分後を区別する（%#）', (model, row, last) => {
    const series = parseRegion(row, start, model, 1, origin, start)
    expect(lastValidHour(series)).toBe(last)
    const at = (index: number) => forecastFrame(model, start, index, series).forecast
    expect(at(last - 1 / 60).field).not.toBeNull()
    expect(at(last).sample?.validAt).toBe(new Date(start + last * HOUR).toISOString())
    expect(at(last).field?.count).toBe(1)
    expect(at(last + 1 / 60)).toMatchObject({
      model,
      index: last + 1 / 60,
      outOfRange: true,
      error: null,
      field: null,
      sample: null,
      profile: null,
      layer: null,
      cells: [],
    })
  })

  it('地上の値だけ残る末尾を除き、周辺の有効格子と途中の欠損を区別する', () => {
    const summit = extendForecast(msm, 96, start, 35)
    const east = { ...extendForecast(msm, 96), longitude: 137.75 }
    east.hourly.wind_speed_700hPa.fill(null, 42)
    east.hourly.cloud_cover_850hPa[38] = null
    east.hourly.precipitation[41] = null
    const series = parseRegion([summit, east], start, 'jma_msm', 2, origin, start)
    const at = (index: number) => forecastFrame('jma_msm', start, index, series).forecast
    expect(lastValidHour(series)).toBe(41)
    expect(at(38)).toMatchObject({ field: null, outOfRange: false })
    expect(at(41)).toMatchObject({ field: { count: 1 }, profile: null, outOfRange: false })
    expect(at(41 + 1 / 60)).toMatchObject({ field: null, outOfRange: true })
    expect(at(95).cells).toEqual([])
  })

  it('有効な格子がない場合も選択日時を保ち、気象を表示しない', () => {
    const series = parseRegion(extendForecast(msm, 96, start, 0), start, 'jma_msm', 1, origin, start)
    expect(lastValidHour(series)).toBe(-1)
    expect(forecastFrame('jma_msm', start, 0, series).forecast).toMatchObject({
      index: 0,
      field: null,
      sample: null,
      cells: [],
    })
  })
})

it('周辺の山の URL で起動すると山を映すコマンドと山域に合った予報を使う', async () => {
  const point = fuji.peaks[1]
  vi.stubGlobal('window', {
    location: { href: 'https://example.org/?area=fuji&point=' + point.id + '&model=gfs' },
    matchMedia: () => ({ matches: false }),
  })
  vi.resetModules()
  const initial = (await import('../src/stores/simulation')).useSimulation.getState()
  expect(initial).toMatchObject({ area: { id: fuji.id }, point, cameraCommand: { action: 'peak' } })
  const summit = fuji.peaks[0]
  request.mockResolvedValueOnce(Response.json({ ...gfs, latitude: summit.lat, longitude: summit.lon }))
  await initial.loadForecast(initial.forecast.model)
  const params = new URL(String(request.mock.calls[0][0])).searchParams
  expect(params.get('models')).toBe('gfs_global')
  expect(Number(params.get('latitude')!.split(',')[0])).toBe(summit.lat)
  expect(Number(params.get('longitude')!.split(',')[0])).toBe(summit.lon)
})

describe('同じ地点・時刻でのモデル比較', () => {
  const point = { name: '選択地点', x: -2560, z: 2400, elevation: 2800 }
  const data = { jma_msm: msm, gfs_global: gfs, ecmwf_ifs025: ifs }
  const modelOf = (input: RequestInfo | URL) =>
    new URL(String(input)).searchParams.get('models') as keyof typeof data

  function currentResponse(input: RequestInfo | URL) {
    const row = structuredClone(data[modelOf(input)])
    const hour = Math.floor(Date.now() / 3_600_000)
    row.hourly.time = row.hourly.time.map((_, i) =>
      new Date((hour + i) * 3_600_000).toISOString().slice(0, 16),
    )
    return Response.json(row)
  }

  async function loadWithDelayedComparisons() {
    const pending = new Map<string, { signal: AbortSignal; finish(response: Response): void }>()
    request
      .mockResolvedValueOnce(Response.json(msm))
      .mockImplementation(
        (input, init) =>
          new Promise<Response>((finish) =>
            pending.set(modelOf(input), { signal: init!.signal!, finish }),
          ),
      )
    await state().loadForecast('jma_msm')
    expect(request).toHaveBeenCalledTimes(1)
    state().setComparing(true)
    expect(request).toHaveBeenCalledTimes(3)
    state().selectHour(2.5)
    state().setPoint(point)
    return { noaa: pending.get('gfs_global')!, ecmwf: pending.get('ecmwf_ifs025')! }
  }

  it('山域切替で全モデルの旧リクエストを破棄し、遅れて届く同モデルの応答も採用しない', async () => {
    const { noaa, ecmwf } = await loadWithDelayedComparisons()
    const previous = state().loadForecast('gfs')
    state().setView(2)
    const summit = fuji.peaks[0]
    request.mockResolvedValueOnce(Response.json({ ...gfs, latitude: summit.lat, longitude: summit.lon }))
    state().selectMountain(fuji, summit)
    expect(noaa.signal.aborted && ecmwf.signal.aborted).toBe(true)
    expect(state()).toMatchObject({
      area: fuji,
      point: summit,
      status: 'loading',
      comparing: false,
      cameraCommand: { id: 2, action: 'peak' },
      forecast: { model: 'gfs', index: 2.5, field: null, series: null, error: null },
    })
    expect(Object.values(state().sources).every((source) => !source)).toBe(true)
    expect(state().getCameraPose()).toBeNull()
    await vi.advanceTimersByTimeAsync(0)
    const latest = state().forecast
    expect(latest.sample).toMatchObject({
      lat: summit.lat,
      lon: summit.lon,
      validAt: '2026-12-23T15:30:00.000Z',
    })
    noaa.finish(Response.json(gfs))
    ecmwf.finish(new Response(null, { status: 503 }))
    await previous
    await vi.advanceTimersByTimeAsync(0)
    expect(state().forecast).toBe(latest)
    expect(state().sources).toEqual({ gfs: latest.series })
    expect(request).toHaveBeenCalledTimes(4)
  })

  it('周辺の山を選ぶと新山域で比較を開き、同一山域内の選び直しは予報を再利用する', async () => {
    const summit = fuji.peaks[0]
    request.mockResolvedValueOnce(Response.json(msm)).mockImplementation(async (input) => {
      const row = data[modelOf(input)]
      return Response.json({ ...row, latitude: summit.lat, longitude: summit.lon })
    })
    await state().loadForecast('jma_msm')
    state().selectHour(1, true)
    state().startMock()
    state().selectMountain(fuji, fuji.peaks[1])
    expect(state()).toMatchObject({
      mock: false,
      playing: false,
      comparing: true,
      point: fuji.peaks[1],
      forecast: { index: 1, field: null },
    })
    await vi.advanceTimersByTimeAsync(0)
    for (const [input] of request.mock.calls.slice(1)) {
      const query = new URL(String(input)).searchParams
      expect(Number(query.get('latitude')!.split(',')[0])).toBe(summit.lat)
      expect(Number(query.get('longitude')!.split(',')[0])).toBe(summit.lon)
    }
    const previous = state().forecast
    for (const model of ['jma_msm', 'gfs', 'ecmwf_ifs'] as const) {
      expect(state().sources[model]).toMatchObject({ model, origin: summit })
    }
    state().selectMountain(fuji, summit)
    expect(state()).toMatchObject({
      comparing: false,
      point: summit,
      cameraCommand: { id: 2, action: 'peak' },
    })
    state().selectMountain(fuji, fuji.peaks[1])
    expect(state().forecast).toBe(previous)
    expect(request).toHaveBeenCalledTimes(4)
  })

  it('新山域に旧山域の格子が返った場合は予報を止め、再取得で復旧する', async () => {
    const summit = fuji.peaks[0]
    request
      .mockResolvedValueOnce(Response.json(msm))
      .mockResolvedValueOnce(Response.json({ ...msm, latitude: summit.lat, longitude: summit.lon }))
    state().selectMountain(fuji, summit)
    await vi.advanceTimersByTimeAsync(0)
    expect(state().forecast).toMatchObject({ error: expect.any(String), series: null, field: null })
    await state().loadForecast('jma_msm', true)
    expect(state().forecast).toMatchObject({ error: null, cells: [{ x: 0, z: 0 }] })
  })

  it('比較を開いてから他モデルを並行取得し、失敗や遅着が表示中の3Dを変えない', async () => {
    const { noaa, ecmwf } = await loadWithDelayedComparisons()
    const scene = state().forecast
    ecmwf.finish(new Response(null, { status: 503 }))
    await vi.advanceTimersByTimeAsync(0)
    expect(state().sources.ecmwf_ifs).toEqual(expect.any(String))
    expect(state().sources.gfs).toBeUndefined()
    expect(state().forecast).toBe(scene)
    noaa.finish(Response.json(gfs))
    await vi.advanceTimersByTimeAsync(0)
    expect(state().sources.gfs).toMatchObject({ model: 'gfs' })
    expect(state().forecast).toBe(scene)
    expect(state().point).toEqual(point)
  })

  it('比較取得中のモデルを選ぶと最新の対象日時で採用し、比較を閉じると他の取得だけ中断する', async () => {
    const { noaa, ecmwf } = await loadWithDelayedComparisons()
    const active = state().loadForecast('gfs')
    state().setComparing(false)
    expect(request).toHaveBeenCalledTimes(3)
    expect(noaa.signal.aborted).toBe(false)
    expect(ecmwf.signal.aborted).toBe(true)
    expect(state().forecast.field).toBeNull()
    ecmwf.finish(Response.json(ifs))
    noaa.finish(Response.json(gfs))
    await active
    expect(state()).toMatchObject({
      point,
      comparing: false,
      forecast: { model: 'gfs', index: 2.5, sample: { validAt: '2026-12-23T15:30:00.000Z' } },
    })
    expect(state().forecast.field).not.toBeNull()
    expect(state().forecast.series).toBe(state().sources.gfs)
    expect(state().sources.ecmwf_ifs).toBeUndefined()
  })

  it('再表示では取得済みの3モデルを使い、明示更新と正時の繰り上げでは全件入れ替える', async () => {
    vi.setSystemTime(start + 58 * 60_000)
    request.mockImplementation(async (input) => currentResponse(input))
    await state().loadForecast('jma_msm')
    state().selectHour(2.5)
    state().setComparing(true)
    await vi.advanceTimersByTimeAsync(0)
    state().setComparing(false)
    state().setComparing(true)
    await state().loadForecast('gfs')
    expect(request).toHaveBeenCalledTimes(3)
    expect(state().forecast.series).toBe(state().sources.gfs)

    for (const force of [true, false]) {
      vi.setSystemTime(Date.now() + 60_000)
      const update = state().loadForecast('gfs', force)
      expect(Object.values(state().sources).every((source) => !source)).toBe(true)
      await update
      await vi.advanceTimersByTimeAsync(0)
      for (const model of ['jma_msm', 'gfs', 'ecmwf_ifs'] as const) {
        expect(state().sources[model]).toMatchObject({ model, fetchedAt: Date.now() })
      }
      expect(state().forecast.sample?.validAt).toBe('2026-12-23T15:30:00.000Z')
    }
    expect(request).toHaveBeenCalledTimes(9)
  })

  it('正時の直後に比較表を開くと新しい期間だけを取得し、失敗したモデルの気象表示を止める', async () => {
    request.mockResolvedValueOnce(Response.json(msm))
    await state().loadForecast('jma_msm')
    state().selectHour(2.5)
    vi.setSystemTime(start + 3_600_000)
    request.mockImplementation(async (input) =>
      modelOf(input) === 'jma_msm' ? new Response(null, { status: 503 }) : currentResponse(input),
    )
    state().setComparing(true)
    expect(state().forecast).toMatchObject({ startMs: Date.now(), field: null, index: 1.5 })
    await vi.advanceTimersByTimeAsync(0)
    for (const [input] of request.mock.calls.slice(1)) {
      expect(new URL(String(input)).searchParams.get('start_hour')).toBe('2026-12-23T14:00')
    }
    expect(state().forecast).toMatchObject({ field: null, error: expect.any(String) })
    expect(state().sources.ecmwf_ifs).toMatchObject({ model: 'ecmwf_ifs' })
    await state().loadForecast('gfs')
    expect(state().forecast.sample?.validAt).toBe('2026-12-23T15:30:00.000Z')
    expect(request).toHaveBeenCalledTimes(4)
  })

  it('正時をまたいで届いた応答を表示せず、新しい期間に切り替える', async () => {
    vi.setSystemTime(start + 3_599_000)
    let finish!: (response: Response) => void
    request
      .mockReturnValueOnce(new Promise<Response>((resolve) => (finish = resolve)))
      .mockResolvedValueOnce(new Response(null, { status: 503 }))
    const pending = state().loadForecast('jma_msm')
    vi.setSystemTime(start + 3_600_000)
    finish(Response.json(msm))
    await pending
    await vi.advanceTimersByTimeAsync(0)
    expect(request).toHaveBeenCalledTimes(2)
    expect(state().forecast).toMatchObject({
      startMs: Date.now(),
      series: null,
      field: null,
      error: expect.any(String),
    })
  })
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

  it('端末では次の正時まで予報を再利用し、明示時は再確認、正時を越えても対象日時を保つ', async () => {
    request.mockImplementation(() => Promise.resolve(Response.json(msm)))
    await state().loadForecast('jma_msm')
    state().selectHour(8)
    vi.setSystemTime(start + 59 * 60_000)
    await state().loadForecast('jma_msm')
    expect(state().forecast.series?.fetchedAt).toBe(start)
    expect(request).toHaveBeenCalledTimes(1)
    await state().loadForecast('jma_msm', true)
    expect(request).toHaveBeenCalledTimes(2)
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

  it('利用上限は明示し、通信エラーの詳細を画面に出さない', async () => {
    request
      .mockResolvedValueOnce(new Response(null, { status: 429 }))
      .mockRejectedValueOnce(new Error('network error for https://example.org/private'))
    await state().loadForecast('jma_msm')
    expect(state().forecast.error).toContain('利用上限')
    await state().loadForecast('jma_msm', true)
    expect(state().forecast.error).toBe('予報を取得できませんでした')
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
