import { Vector3 } from 'three/webgpu'
import { cameraLimits, cameraViews, type Pose } from '../engine/camera/CameraPresets'
import { peaks } from '../utils/geo'
import type { ForecastModel } from '../weather/openMeteo'
import type { ForecastPoint } from '../weather/point'
import { HOUR, LAST_HOUR, models, type ForecastWindow } from './forecast'

export type { Pose }
export type SelectedPoint = ForecastPoint & { name: string }

export function terrainPoint(x: number, z: number, elevation: number): SelectedPoint | null {
  // The terrain release covers a 50 km radius around Yari.
  if (!(Math.hypot(x, z) <= 50_000 && elevation >= 0 && elevation <= 4000)) return null
  return { name: '選択地点', x, z, elevation }
}

interface ShareState {
  forecast: Pick<ForecastWindow, 'model' | 'startMs' | 'index'>
  view: number
  point: SelectedPoint
  getCameraPose(): Pose | null
}

export function createShareUrl(href: string, state: ShareState) {
  const url = new URL(href)
  const params = url.searchParams
  const { forecast, point, view } = state
  const time = forecast.startMs + Math.round(forecast.index * 60) * 60_000
  params.set('area', 'yari')
  params.set('time', new Date(time).toISOString())
  params.set('model', forecast.model)
  params.set('view', cameraViews[view])
  const peak = peaks.find((p) => p.name === point.name)
  params.set('point', peak?.name ?? [point.x, point.z, point.elevation].join(','))
  const pose = state.getCameraPose()
  if (pose) {
    const { eye, yaw, pitch, distance } = pose
    const rounded = [
      eye.x.toFixed(3),
      eye.y.toFixed(3),
      eye.z.toFixed(3),
      yaw.toFixed(7),
      pitch.toFixed(7),
      distance.toFixed(3),
    ]
    params.set('camera', rounded.join(','))
  } else params.delete('camera')
  return url.href
}

function tuple(value: string, count: number) {
  const parts = value.split(',')
  if (parts.length !== count || parts.some((s) => !/^-?\d+(?:\.\d+)?$/.test(s))) return null
  const numbers = parts.map(Number)
  return numbers.every(Number.isFinite) ? numbers : null
}

function readPoint(value: string) {
  const peak = peaks.find((p) => p.name === value)
  if (peak) return peak
  const values = tuple(value, 3)
  return values && terrainPoint(values[0], values[1], values[2])
}

function readPose(value: string): Pose | null {
  const values = tuple(value, 6)
  if (!values) return null
  const [x, y, z, yaw, pitch, distance] = values
  // Allow millimetre rounding on the radius enforced by avoidTerrain.
  if (
    Math.hypot(x, z) > cameraLimits.radius + 0.001 ||
    y < 0 ||
    y > cameraLimits.altitude ||
    Math.abs(yaw) > Math.PI + 1e-7 ||
    Math.abs(pitch) >= Math.PI / 2 ||
    distance < cameraLimits.minDistance ||
    distance > cameraLimits.maxDistance
  )
    return null
  return { eye: new Vector3(x, y, z), yaw, pitch, distance }
}

interface SharedView {
  model: ForecastModel
  index: number
  view: number
  point: SelectedPoint
  pose: Pose | null
  notice: string
}

export function restoreFromUrl(href: string, startMs: number): SharedView {
  const params = new URL(href).searchParams
  const state: SharedView = {
    model: 'jma_msm',
    index: 0,
    view: cameraViews.indexOf('sea'),
    point: peaks[0],
    pose: null,
    notice: '',
  }
  // Coordinates and camera poses are local to the area's projection.
  if (params.has('area') && params.get('area') !== 'yari') {
    return { ...state, notice: '未対応の山域のため、槍ヶ岳の初期表示に戻しました。' }
  }

  const invalid: string[] = []
  const model = params.get('model')
  if (model !== null) {
    if (Object.hasOwn(models, model)) state.model = model as ForecastModel
    else invalid.push('モデル')
  }
  const view = params.get('view')
  if (view !== null) {
    const index = cameraViews.findIndex((v) => v === view)
    if (index >= 0) state.view = index
    else invalid.push('視点')
  }
  const camera = params.get('camera')
  if (camera !== null) {
    state.pose = readPose(camera)
    if (!state.pose) invalid.push('カメラ')
  }
  const point = params.get('point')
  if (point !== null) {
    const target = readPoint(point)
    if (target) state.point = target
    else invalid.push('地点')
  }
  const time = params.get('time')
  if (time !== null) {
    const ms = Date.parse(time)
    // Require an absolute UTC minute and reject calendar overflow such as February 30.
    if (
      !/^\d{4}-\d\d-\d\dT\d\d:\d\d(?::00(?:\.000)?)?Z$/.test(time) ||
      !Number.isFinite(ms) ||
      new Date(ms).toISOString().slice(0, 16) !== time.slice(0, 16)
    ) {
      invalid.push('日時')
    } else {
      const index = (ms - startMs) / HOUR
      state.index = Math.max(0, Math.min(index, LAST_HOUR))
      if (index !== state.index)
        state.notice = '共有された日時は予報期間外です。最も近い予報時刻を表示しています。'
    }
  }
  if (invalid.length) state.notice += '共有リンクの' + invalid.join('・') + 'を復元できませんでした。'
  return state
}
