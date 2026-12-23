import { expect, it } from 'vitest'
import { cameraPreset, cameraRadius } from '../src/engine/camera/CameraPresets'
import { HOUR, LAST_HOUR } from '../src/stores/forecast'
import { createShareUrl, pointParameter, restoreFromUrl, terrainPoint } from '../src/stores/share'
import { areas, defaultArea } from '../src/utils/geo'

const base = 'https://example.org/peaklapse/?backend=webgl2'
const startMs = Date.parse('2026-12-23T13:00:00Z')
const forecast = { startMs, model: 'ecmwf_ifs', index: 182 / 60 } as const
const fuji = areas.find((area) => area.id === 'fuji')!

it('v0.5の槍ヶ岳で共有した山頂視点と地形地点を新しい原点で復元する', () => {
  const previous =
    base +
    '&area=yari&time=2026-12-23T16:02Z&model=gfs&view=summit&point=15,-5,3177&camera=14.541,3179,-4.978,0,0,1500'
  const restored = restoreFromUrl(previous, startMs)
  const summit = cameraPreset('summit', false).eye
  expect(restored.pose!.eye.x).toBeCloseTo(summit.x, 2)
  expect(restored.pose!.eye.z).toBeCloseTo(summit.z, 2)
  expect(restored.point).toEqual(terrainPoint(2, 4, 3177))
  expect(restored.notice).toBe('')
  const wrong = restoreFromUrl(previous + '&origin=' + fuji.peaks[0].id, startMs)
  expect(wrong.pose).toBeNull()
  expect(wrong.point).toBe(defaultArea.peaks[0])
  expect(wrong.notice).toContain('原点')
})

it('共有リンクに認証リダイレクト由来のパラメーターやフラグメントを残さない', () => {
  const url = new URL(
    createShareUrl(base + '&code=example&state=opaque#token', {
      area: defaultArea,
      forecast,
      point: defaultArea.peaks[0],
      view: 0,
      getCameraPose: () => null,
    }),
  )
  expect(url.hash).toBe('')
  expect([...url.searchParams.keys()]).toEqual([
    'backend',
    'area',
    'origin',
    'time',
    'model',
    'view',
    'point',
  ])
  expect(url.pathname).toBe('/peaklapse/')
})

it('共有時の日時・モデル・山頂・カメラを、1時間後に開いても復元する', () => {
  const pose = cameraPreset('hotaka', false)
  const point = defaultArea.peaks.find((peak) => peak.name === '奥穂高岳')!
  const url = createShareUrl(base, {
    area: defaultArea,
    forecast,
    point,
    view: 2,
    getCameraPose: () => pose,
  })
  const params = new URL(url).searchParams
  expect(params.get('backend')).toBe('webgl2')
  expect(params.get('area')).toBe('yari')
  expect(params.get('time')).toBe('2026-12-23T16:02:00.000Z')
  expect(params.get('point')).toBe('奥穂高岳')
  const restored = restoreFromUrl(url, startMs + HOUR)
  expect(restored).toMatchObject({
    index: 122 / 60,
    model: forecast.model,
    point,
    view: 2,
    notice: '',
  })
  expect(restored.pose!.eye.distanceTo(pose.eye)).toBeLessThan(0.001)
  expect(restored.pose!.yaw).toBeCloseTo(pose.yaw, 6)
  expect(restored.pose!.pitch).toBeCloseTo(pose.pitch, 6)
  expect(restored.pose!.distance).toBeCloseTo(pose.distance, 3)
})

it('指定地点とほぼ真北の向きを保持し、カメラ未準備時は以前のURLの座標を残さない', () => {
  const pose = { ...cameraPreset('summit', true), yaw: 1e-7 }
  const state = {
    area: defaultArea,
    forecast,
    view: 1,
    point: terrainPoint(-542, 836, 2531)!,
    getCameraPose: () => pose,
  }
  const url = createShareUrl(base, state)
  expect(restoreFromUrl(url, startMs)).toMatchObject({
    point: state.point,
    pose: { yaw: pose.yaw },
    notice: '',
  })
  const next = createShareUrl(url, { ...state, getCameraPose: () => null })
  expect(restoreFromUrl(next, startMs)).toMatchObject({ view: 1, pose: null, notice: '' })
})

it('山域別の山頂・カメラ・視点で共有し、以前の山域のパラメーターを上書きする', () => {
  const pose = cameraPreset('crater', false, fuji)
  const point = fuji.peaks[1]
  const url = createShareUrl(base + '&area=yari&point=槍ヶ岳&view=hotaka', {
    area: fuji,
    forecast,
    point,
    view: 2,
    getCameraPose: () => pose,
  })
  const params = new URL(url).searchParams
  expect(params.get('area')).toBe('fuji')
  expect(params.get('view')).toBe('crater')
  const state = restoreFromUrl(url, startMs)
  expect(state.area).toBe(fuji)
  expect(state).toMatchObject({ point, view: 2, focusPeak: false, notice: '' })
  expect(state.pose!.eye.distanceTo(pose.eye)).toBeLessThan(0.001)
})

it('同名の山は ID で区別し、別山域の ID は適用しない', () => {
  const matches = fuji.peaks.filter((peak) => peak.name === '毛無山')
  expect(matches.length).toBeGreaterThan(1)
  for (const peak of matches) {
    expect(pointParameter(fuji, peak)).toBe(peak.id)
    expect(restoreFromUrl(base + '&area=fuji&point=' + peak.id, startMs).point).toBe(peak)
  }
  const ambiguous = restoreFromUrl(base + '&area=fuji&point=毛無山', startMs)
  expect(ambiguous.point).toBe(fuji.peaks[0])
  expect(ambiguous.notice).toContain('地点')
  const wrong = restoreFromUrl(base + '&area=yari&point=' + matches[0].id, startMs)
  expect(wrong.point).toBe(defaultArea.peaks[0])
  expect(wrong.notice).toContain('地点')
})

it('周辺の山を指定し視点もカメラもない URL だけ山を中心に映す', () => {
  const link = base + '&area=fuji&point='
  const other = link + fuji.peaks[1].id
  expect(restoreFromUrl(other, startMs).focusPeak).toBe(true)
  expect(restoreFromUrl(other + '&view=sea', startMs).focusPeak).toBe(false)
  expect(restoreFromUrl(other + '&camera=1,1000,0,0,0,500', startMs).focusPeak).toBe(false)
  expect(restoreFromUrl(link + fuji.peaks[0].id, startMs).focusPeak).toBe(false)
  expect(restoreFromUrl(link + '0,0,3000', startMs).focusPeak).toBe(false)
})

it('別山域の視点や、選択した山域の半径外の地点・カメラを復元しない', () => {
  const edge = fuji.radiusKm * 1000
  expect(terrainPoint(edge, 0, 100, fuji)).not.toBeNull()
  const point = `&point=${edge + 1},0,100`
  const camera = `&camera=${cameraRadius(fuji) + 1},3000,0,0,0,100`
  const state = restoreFromUrl(base + '&area=fuji&view=hotaka' + point + camera, startMs)
  expect(state).toMatchObject({ view: 3, point: fuji.peaks[0], pose: null })
  expect(state.notice).toContain('視点・カメラ・地点')
})

it.each([
  [-1, 0],
  [0, 0],
  [24, 24],
  [123.5, 123.5],
  [LAST_HOUR, LAST_HOUR],
  [168, LAST_HOUR],
])('時間窓から %i 時間のリンクで最寄り時刻に移動し、期間外だけ通知する', (hours, expected) => {
  const time = new Date(startMs + hours * HOUR).toISOString()
  const state = restoreFromUrl(base + '&time=' + time + '&model=gfs', startMs)
  expect(state).toMatchObject({ index: expected, model: 'gfs' })
  expect(state.notice.includes('予報期間外')).toBe(hours !== expected)
})

it('未対応の山域の座標やカメラは槍ヶ岳に流用しない', () => {
  const initial = restoreFromUrl(base, startMs)
  expect(initial).toMatchObject({ point: defaultArea.peaks[0], notice: '' })
  const state = restoreFromUrl(base + '&area=other&point=10,20,30&camera=0,0,0,0,0,100', startMs)
  expect(state).toEqual({ ...initial, notice: expect.stringContaining('未対応') })
})

it.each([
  'model=constructor',
  'model=__proto__',
  'view=100',
  'camera=0,100,0,0,0,0',
  'camera=46001,100,0,0,0,50',
  'camera=0,100,0,NaN,0,50',
  'point=,3,10',
  'point=30000,40001,10',
  'point=0,0,Infinity',
  'point=0,0,-1',
  'time=2026-02-30T13:30Z',
  'time=2026-12-23T14:00',
])('不正なパラメーター %s は初期値に戻し、案内を表示する', (param) => {
  const state = restoreFromUrl(base + '&' + param, startMs)
  expect(state).toEqual({
    ...restoreFromUrl(base, startMs),
    notice: expect.stringContaining('復元できません'),
  })
})
