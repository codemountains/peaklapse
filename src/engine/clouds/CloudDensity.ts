import type { Node } from 'three/webgpu'
import { clamp, float, smoothstep, texture, texture3D, vec2, vec3 } from 'three/tsl'
import type { CloudNoise } from './CloudNoise'
import { metresPerDriftUnit, type WeatherRenderer } from './WeatherRenderer'

export function heightFraction(w: WeatherRenderer, p: Node<'vec3'>) {
  return p.y.sub(w.base).div(w.depth)
}

/** All samplers within divergent ray loops use an explicit mip level. */
export function cloudDensity(w: WeatherRenderer, maps: CloudNoise, p: Node<'vec3'>, detail: boolean) {
  const h = heightFraction(w, p)
  const uv = p.xz.mul(w.scale).add(w.origin)
  const slice = texture3D(w.volume, vec3(h, uv), 0)
  const coverage = w.coverage.mul(slice.r)
  const offset = vec3(slice.b, 0, slice.a).mul(metresPerDriftUnit).div(slice.r.max(0.0001))
  const u = p.sub(w.drift).sub(offset)
  const weather = texture(maps.weather, u.xz.div(23500).add(vec2(0.25, 0.06)), 0).r
  const shear = vec3(h.mul(0.056), w.evolution, h.mul(0.028))
  const mass = texture3D(maps.base, u.div(vec3(4100, 2630, 3970)).add(shear), 0).r
  const smaller = texture3D(maps.base, u.zyx.div(1190).sub(shear), 0).r
  const shape = mass.mul(0.76).add(smaller.mul(0.34)).sub(0.05)
  const profile = h.sub(0.45).pow2().mul(1.42)
  const macro = shape.mul(0.64).add(weather.mul(0.36)).sub(profile)
  const threshold = float(0.751).sub(coverage.mul(0.55))
  let field = macro.sub(threshold)
  if (detail) {
    const turbulence = texture3D(maps.detail, u.zxy.div(610).sub(shear.mul(2)), 0).r
    const wisps = texture3D(maps.detail, u.yzx.div(198).add(shear), 0).r
    field = field.add(turbulence.sub(0.5).mul(0.27)).add(wisps.sub(0.5).mul(0.082)).sub(0.019)
  }
  const edge = smoothstep(0, 0.15, h).mul(smoothstep(0.86, 1, h).oneMinus())
  return clamp(field.mul(3.45), 0, 1)
    .mul(edge)
    .mul(w.density)
    .mul(slice.g)
    .mul(smoothstep(0, 0.16, coverage))
}
