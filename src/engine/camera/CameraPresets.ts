import { Vector3 } from 'three/webgpu'
import { peaks } from '../../utils/geo'

export const cameraViews = ['aerial', 'summit', 'hotaka', 'sea', 'valley'] as const
export type CameraPreset = (typeof cameraViews)[number]
export const cameraLimits = {
  radius: 46_000,
  altitude: 22_000,
  minDistance: 10,
  maxDistance: 42_000,
} as const

// The gazetteer coordinates are rounded to arcseconds. At internal z16 the
// highest DEM sample in the block lies 15.4 m north-east of that point.
export const summit = { x: 14.54069169, z: -4.97797659 }
const hotaka = peaks.find((peak) => peak.name === '奥穂高岳')!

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

export function cameraPreset(id: CameraPreset, portrait: boolean): Pose {
  switch (id) {
    case 'aerial':
      return aimed(new Vector3(1350, 3110, 440), new Vector3(-50, 2920, portrait ? 20 : 145))
    case 'summit':
      return aimed(new Vector3(summit.x, 3178, summit.z), new Vector3(hotaka.x, 2530, hotaka.z))
    case 'hotaka':
      return aimed(new Vector3(hotaka.x + 200, 3460, hotaka.z - 150), new Vector3(0, 2360, 0))
    case 'sea':
      return aimed(new Vector3(2230, 3070, -3480), new Vector3(-130, 2550, portrait ? 440 : 1370))
    case 'valley':
      return aimed(new Vector3(1180, 2400, 1270), new Vector3(0, 2820, 0))
  }
}
