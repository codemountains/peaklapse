import type { MeshStandardNodeMaterial, Node } from 'three/webgpu'
import { float, Fn, If, int, Loop, positionWorld } from 'three/tsl'
import type { SunController } from '../atmosphere/SunController'
import type { WeatherRenderer } from './WeatherRenderer'
import type { CloudNoise } from './CloudNoise'
import { cloudDensity } from './CloudDensity'

export function shadeTerrain(
  material: MeshStandardNodeMaterial,
  weather: WeatherRenderer,
  noise: CloudNoise,
  sun: SunController,
) {
  const attenuation = Fn(() => {
    const depth = float(0).toVar()
    const p = positionWorld
    const y = sun.direction.y.max(0.04)
    const start = weather.base.sub(p.y).max(0)
    const end = weather.base.add(weather.depth).sub(p.y)
    If(
      weather.shadowSteps
        .greaterThan(0)
        .and(end.greaterThan(start))
        .and(weather.coverage.greaterThan(0))
        .and(sun.direction.y.greaterThan(0)),
      () => {
        const ds = end.sub(start).div(y.mul(weather.shadowSteps))
        Loop(int(weather.shadowSteps), ({ i }) => {
          const q = p.add(sun.direction.mul(start.div(y).add(ds.mul(float(i).add(0.5)))))
          depth.addAssign(cloudDensity(weather, noise, q, false).mul(ds))
        })
      },
    )
    return depth.mul(-0.0038).exp().mul(0.62).add(0.38)
  })()
  if (material.colorNode) material.colorNode = (material.colorNode as Node<'vec3'>).mul(attenuation)
}
