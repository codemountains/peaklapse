import { Ray, Vector3 } from 'three/webgpu'
import { cameraLimits } from './CameraPresets'

export interface Surface {
  heightAt(x: number, z: number): number
}

export const eyeHeight = 1.7

export function avoidTerrain(surface: Surface, eye: Vector3) {
  const radius = Math.hypot(eye.x, eye.z)
  if (radius > cameraLimits.radius) {
    eye.x *= cameraLimits.radius / radius
    eye.z *= cameraLimits.radius / radius
  }
  const floor = surface.heightAt(eye.x, eye.z) + eyeHeight
  eye.y = Math.max(floor, Math.min(cameraLimits.altitude, eye.y))
}

// Start with sub-metre samples near the eye. Bisect only the first intersection
// along the pointer ray. This avoids querying every triangle in every tile.
export function pickTerrain(surface: Surface, ray: Ray) {
  const point = new Vector3()
  function below(t: number) {
    ray.at(t, point)
    const ground = surface.heightAt(point.x, point.z)
    return ground > 0 && point.y <= ground
  }
  let previous = 0
  for (let t = 0.5; t < 65000; t += Math.min(60, 0.5 + t * 0.012)) {
    if (below(t)) {
      let hi = t
      for (let j = 0; j < 12; j++) {
        const mid = (previous + hi) / 2
        if (below(mid)) hi = mid
        else previous = mid
      }
      return ray.at(hi, point)
    }
    if (point.y < 0 || (point.y > 4000 && ray.direction.y > 0)) break
    previous = t
  }
  return null
}
