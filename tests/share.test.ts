import { expect, it } from 'vitest'
import { cameraPreset } from '../src/engine/camera/CameraPresets'
import { HOUR, LAST_HOUR } from '../src/stores/forecast'
import { createShareUrl, restoreFromUrl, terrainPoint } from '../src/stores/share'
import { peaks } from '../src/utils/geo'

const base = 'https://example.org/peaklapse/?backend=webgl2'
const startMs = Date.parse('2026-12-23T13:00:00Z')
const forecast = { startMs, model: 'ecmwf_ifs', index: 182 / 60 } as const

it('共有時の日時・モデル・山頂・カメラを、1時間後に開いても復元する', () => {
  const pose = cameraPreset('hotaka', false)
  const url = createShareUrl(base, { forecast, point: peaks[6], view: 2, getCameraPose: () => pose })
  const params = new URL(url).searchParams
  expect(params.get('backend')).toBe('webgl2')
  expect(params.get('area')).toBe('yari')
  expect(params.get('time')).toBe('2026-12-23T16:02:00.000Z')
  expect(params.get('point')).toBe('奥穂高岳')
  const restored = restoreFromUrl(url, startMs + HOUR)
  expect(restored).toMatchObject({
    index: 122 / 60,
    model: forecast.model,
    point: peaks[6],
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
  const state = { forecast, view: 1, point: terrainPoint(-542, 836, 2531)!, getCameraPose: () => pose }
  const url = createShareUrl(base, state)
  expect(restoreFromUrl(url, startMs)).toMatchObject({
    point: state.point,
    pose: { yaw: pose.yaw },
    notice: '',
  })
  const next = createShareUrl(url, { ...state, getCameraPose: () => null })
  expect(restoreFromUrl(next, startMs)).toMatchObject({ view: 1, pose: null, notice: '' })
})

it.each([
  [-1, 0],
  [0, 0],
  [LAST_HOUR, LAST_HOUR],
  [24, LAST_HOUR],
])('時間窓から %i 時間のリンクで最寄り時刻に移動し、期間外だけ通知する', (hours, expected) => {
  const time = new Date(startMs + hours * HOUR).toISOString()
  const state = restoreFromUrl(base + '&time=' + time + '&model=gfs', startMs)
  expect(state).toMatchObject({ index: expected, model: 'gfs' })
  expect(state.notice.includes('予報期間外')).toBe(hours !== expected)
})

it('未対応の山域の座標やカメラは槍ヶ岳に流用しない', () => {
  const initial = restoreFromUrl(base, startMs)
  expect(initial).toMatchObject({ point: peaks[0], notice: '' })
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
