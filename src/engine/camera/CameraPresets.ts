import { Vector3 } from 'three/webgpu'
import { areas, defaultArea, tileBounds, type MountainArea, type Peak } from '../../utils/geo'
import { segments } from '../terrain/TerrainLOD'

export const cameraLimits = {
  altitude: 22_000,
  minDistance: 10,
  maxDistance: 42_000,
} as const

// Keep the outer 8% of the released terrain beyond the camera's reach.
export function cameraRadius(area: MountainArea) {
  return area.radiusKm * 1000 * 0.92
}

// Anchor each summit camera to the highest vertex in its z16 DEM. Recompute
// the local coordinates when the catalog's projection origin changes.
function summitVertex(area: MountainArea, tileX: number, tileY: number, col: number, row: number) {
  const { x, z, size } = tileBounds(16, tileX, tileY, area.peaks[0])
  return { x: x + col * (size / segments), z: z + row * (size / segments) }
}

const yari = areas.find((area) => area.id === 'yari')!
const fuji = areas.find((area) => area.id === 'fuji')!
export const summit = summitVertex(yari, 57825, 25657, 127, 119)
const kengamine = summitVertex(fuji, 58022, 25878, 69, 42)
const hotaka = yari.peaks.find((p) => p.id === 'mountain-000539')!

export interface Pose {
  eye: Vector3
  yaw: number
  pitch: number
  distance: number
}

export function aimed(eye: Vector3, focus: Vector3): Pose {
  const delta = focus.clone().sub(eye)
  return {
    eye,
    yaw: Math.atan2(delta.x, -delta.z),
    pitch: Math.atan2(delta.y, Math.hypot(delta.x, delta.z)),
    distance: delta.length(),
  }
}

type Position = [x: number, y: number, z: number]

function view<Id extends string>(
  id: Id,
  label: string,
  detail: string,
  eye: Position,
  focus: Position,
  portraitFocus: Position = focus,
) {
  return {
    id,
    label,
    detail,
    pose: (portrait: boolean) =>
      aimed(new Vector3(...eye), new Vector3(...(portrait ? portraitFocus : focus))),
  }
}

// URL identifiers, labels and poses stay together. Each camera uses metres
// relative to its own area's origin, with altitude above sea level.
const presets = {
  yari: [
    view('aerial', '南東上空', '槍ヶ岳を見渡す', [1350, 3110, 440], [-50, 2920, 145], [-50, 2920, 20]),
    view(
      'summit',
      '槍ヶ岳山頂',
      '穂高連峰を望む',
      [summit.x, 3178, summit.z],
      [hotaka.x, 2530, hotaka.z],
    ),
    view('hotaka', '穂高連峰', '北の槍ヶ岳を望む', [hotaka.x + 200, 3460, hotaka.z - 150], [0, 2360, 0]),
    view(
      'sea',
      '北東上空',
      '槍ヶ岳と穂高連峰を望む',
      [2230, 3070, -3480],
      [-130, 2550, 1370],
      [-130, 2550, 440],
    ),
    view('valley', '槍沢', '谷から槍ヶ岳を見上げる', [1180, 2400, 1270], [0, 2820, 0]),
  ],
  fuji: [
    view('aerial', '南東上空', '剣ヶ峯と山頂の稜線を望む', [1760, 4150, 1640], [310, 3500, -190]),
    view(
      'summit',
      '富士山山頂',
      '剣ヶ峯から火口を望む',
      [kengamine.x, 3776, kengamine.z],
      [370, 3660, -230],
    ),
    view('crater', '火口上空', '山頂の火口を見下ろす', [330, 4910, 180], [330, 3560, -220]),
    view(
      'sea',
      '北東上空',
      '富士山と裾野を見渡す',
      [2400, 3200, -5900],
      [220, 2470, -100],
      [160, 2760, -100],
    ),
    view('foot', '南西山麓', '裾野から富士山を見上げる', [-6300, 1970, 3320], [0, 2680, 0]),
  ],
}

// Newly published areas can be explored before bespoke views are added.
export function cameraOptions(area: MountainArea) {
  if (Object.hasOwn(presets, area.id)) return presets[area.id as keyof typeof presets]
  const { name, elevation } = area.peaks[0]
  const range = Math.min(4000, cameraRadius(area))
  const focus: Position = [0, Math.max(0, elevation - range * 0.08), 0]
  return [
    view(
      'aerial',
      '南東上空',
      name + 'を見渡す',
      [0.35 * range, elevation + 0.15 * range, 0.25 * range],
      focus,
    ),
    view('summit', '山頂', name + 'から北を望む', [0, elevation, 0], [0, focus[1], -range]),
    view('west', '西側上空', '西から' + name + 'を望む', [-range, elevation + 0.15 * range, 0], focus),
    view(
      'sea',
      '北東上空',
      name + 'と周辺を望む',
      [0.6 * range, elevation + 0.08 * range, -0.8 * range],
      focus,
    ),
    view(
      'foot',
      '南側山麓',
      '南から' + name + 'を見上げる',
      [0, Math.max(0, elevation - 0.25 * range), 0.75 * range],
      focus,
    ),
  ]
}

export type CameraPreset = ReturnType<typeof cameraOptions>[number]['id']

export function cameraViews(area: MountainArea): CameraPreset[] {
  return cameraOptions(area).map((option) => option.id)
}

export function cameraPreset(id: CameraPreset, portrait: boolean, area = defaultArea): Pose {
  const option = cameraOptions(area).find((option) => option.id === id)
  if (!option) throw new Error(`${area.name}に未対応の視点です`)
  return option.pose(portrait)
}

export function peakOverview(peak: Peak, area: MountainArea): Pose {
  const { x, elevation, z } = peak
  const eye = new Vector3(x + 1500, 0, z + 850)
  // For summits near or beyond the camera limit, move in from the edge
  // instead of clamping the eye directly above the target.
  const radius = cameraRadius(area)
  if (eye.length() > radius) {
    const distance = Math.hypot(x, z)
    eye.set(x, 0, z).setLength(Math.min(radius, Math.max(0, distance - 1700)))
  }
  eye.y = elevation + Math.max(760, Math.hypot(x - eye.x, z - eye.z) * 0.44)
  return aimed(eye, new Vector3(x, elevation, z))
}
