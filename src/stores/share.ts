import { Vector3 } from 'three/webgpu'
import { cameraLimits, cameraRadius, cameraViews, type Pose } from '../engine/camera/CameraPresets'
import { areas, defaultArea, geoToWorld, worldToGeo, type MountainArea } from '../utils/geo'
import type { ForecastModel } from '../weather/openMeteo'
import type { ForecastPoint } from '../weather/point'
import { HOUR, LAST_HOUR, models, type ForecastWindow } from './forecast'

export type { Pose }
export type SelectedPoint = ForecastPoint & { name: string; id?: string; representative?: boolean }

export function terrainPoint(
  x: number,
  z: number,
  elevation: number,
  area = defaultArea,
): SelectedPoint | null {
  if (!(Math.hypot(x, z) <= area.radiusKm * 1000 && elevation >= 0 && elevation <= 4000)) return null
  return { name: '選択地点', x, z, elevation }
}

interface ShareState {
  area: MountainArea
  forecast: Pick<ForecastWindow, 'model' | 'startMs' | 'index'>
  view: number
  point: SelectedPoint
  getCameraPose(): Pose | null
}

function uniquePeak(area: MountainArea, name: string) {
  const matches = area.peaks.filter((peak) => peak.name === name)
  return matches.length === 1 ? matches[0] : null
}

// Keep existing name-based links readable. Names shared by multiple peaks in
// the same area must use the stable identifier to avoid guessing on restore.
export function pointParameter(area: MountainArea, point: SelectedPoint) {
  if (!point.id) return [point.x, point.z, point.elevation].join(',')
  return uniquePeak(area, point.name)?.id === point.id ? point.name : point.id
}

// Rebuild the query from known application state. Authentication redirects
// and arbitrary fragments must never be carried into a copied link.
export function shareBaseUrl(href: string) {
  const url = new URL(href)
  url.search = url.searchParams.get('backend') === 'webgl2' ? '?backend=webgl2' : ''
  url.hash = ''
  url.username = ''
  url.password = ''
  return url
}

export function createShareUrl(href: string, state: ShareState) {
  const url = shareBaseUrl(href)
  const params = url.searchParams
  const { area, forecast, point, view } = state
  const time = forecast.startMs + Math.round(forecast.index * 60) * 60_000
  params.set('area', area.id)
  params.set('origin', area.peaks[0].id)
  params.set('time', new Date(time).toISOString())
  params.set('model', forecast.model)
  params.set('view', cameraViews(area)[view])
  params.set('point', pointParameter(area, point))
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
  }
  return url.href
}

function tuple(value: string, count: number) {
  const parts = value.split(',')
  if (parts.length !== count || parts.some((s) => !/^-?\d+(?:\.\d+)?$/.test(s))) return null
  const numbers = parts.map(Number)
  return numbers.every(Number.isFinite) ? numbers : null
}

function readPoint(value: string, area: MountainArea): SelectedPoint | null {
  const peak = area.peaks.find((p) => p.id === value) ?? uniquePeak(area, value)
  if (peak) return peak
  const values = tuple(value, 3)
  return values && terrainPoint(values[0], values[1], values[2], area)
}

function readPose(value: string, area: MountainArea): Pose | null {
  const values = tuple(value, 6)
  if (!values) return null
  const [x, y, z, yaw, pitch, distance] = values
  // Allow millimetre rounding on the radius enforced by avoidTerrain.
  if (
    Math.hypot(x, z) > cameraRadius(area) + 0.001 ||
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
  area: MountainArea
  model: ForecastModel
  index: number
  view: number
  point: SelectedPoint
  focusPeak: boolean
  pose: Pose | null
  notice: string
}

// v0.5 stored local metres relative to Yari's rounded arcsecond coordinates.
// Preserve the geographic positions when importing these links into the new DEM.
function restoreLegacyPosition(state: SharedView) {
  const previous = { lat: 36 + 20 / 60 + 31 / 3600, lon: 137 + 38 / 60 + 51 / 3600 }
  const reproject = (x: number, z: number, elevation: number) => {
    const geo = worldToGeo(x, elevation, z, previous)
    return geoToWorld(geo.lat, geo.lon, elevation, state.area.peaks[0])
  }
  if (state.pose) {
    const { x, y, z } = state.pose.eye
    const eye = reproject(x, z, y)
    if (Math.hypot(eye.x, eye.z) <= cameraRadius(state.area)) state.pose.eye = eye
    else state.pose = null
  }
  if (!state.point.id) {
    const { x, z, elevation } = state.point
    const p = reproject(x, z, elevation)
    state.point =
      terrainPoint(Math.round(p.x), Math.round(p.z), elevation, state.area) ?? state.area.peaks[0]
  }
}

export function restoreFromUrl(href: string, startMs: number): SharedView {
  const params = new URL(href).searchParams
  const id = params.get('area') ?? defaultArea.id
  const area = areas.find((a) => a.id === id) ?? defaultArea
  const views = cameraViews(area)
  const state: SharedView = {
    area,
    model: 'jma_msm',
    index: 0,
    view: views.indexOf('sea'),
    point: area.peaks[0],
    focusPeak: false,
    pose: null,
    notice: '',
  }
  // Coordinates and camera poses are local to the area's projection.
  if (area.id !== id) {
    return { ...state, notice: `未対応の山域のため、${state.point.name}の初期表示に戻しました。` }
  }
  const origin = params.get('origin')
  if (origin !== null && origin !== area.peaks[0].id)
    return { ...state, notice: '共有リンクの原点が異なるため、山域の初期表示に戻しました。' }

  const invalid: string[] = []
  const model = params.get('model')
  if (model !== null) {
    if (Object.hasOwn(models, model)) state.model = model as ForecastModel
    else invalid.push('モデル')
  }
  const view = params.get('view')
  if (view !== null) {
    const index = views.findIndex((v) => v === view)
    if (index >= 0) state.view = index
    else invalid.push('視点')
  }
  const camera = params.get('camera')
  if (camera !== null) {
    state.pose = readPose(camera, area)
    if (!state.pose) invalid.push('カメラ')
  }
  const point = params.get('point')
  if (point !== null) {
    const target = readPoint(point, area)
    if (target) {
      state.point = target
      state.focusPeak =
        view === null && !state.pose && target.id !== undefined && target.id !== area.peaks[0].id
    } else invalid.push('地点')
  }
  const time = params.get('time')
  if (!origin && params.get('area') === 'yari' && time && point && view) restoreLegacyPosition(state)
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
