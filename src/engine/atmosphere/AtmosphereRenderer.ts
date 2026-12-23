import type { Node } from 'three/webgpu'
import { clamp, dot, exp, float, mix, pow, smoothstep, uniform, vec3 } from 'three/tsl'
import type { SunController } from './SunController'
import type { CameraRay } from '../nodes/CameraRay'

type V3 = Node<'vec3'>
type F = Node<'float'>

export function phaseHG(mu: F, g: number) {
  return float(1 - g * g).div(
    pow(
      float(1 + g * g)
        .sub(mu.mul(2 * g))
        .max(0.001),
      1.5,
    ),
  )
}

// Single scattering approximation. Air mass increases towards the horizon,
// with distinct Rayleigh (molecules) and Mie (aerosol) scale heights.
export class AtmosphereRenderer {
  readonly haze = uniform(1)
  readonly refinement = uniform(1)
  readonly sun: SunController
  private readonly viewer: CameraRay
  constructor(sun: SunController, viewer: CameraRay) {
    this.sun = sun
    this.viewer = viewer
  }

  sky(dir: V3) {
    const { direction, day, direct, lightColor, warmth } = this.sun
    const mu = clamp(dot(dir, direction), -1, 1)
    const rayleighPhase = mu.mul(mu).add(1).mul(0.75)
    const miePhase = phaseHG(mu, 0.78)
    const up = dir.y.max(0)
    const altitude = this.viewer.origin.y.max(0)
    const column = exp(altitude.div(-8400)).div(up.add(0.09))
    const aerosol = exp(altitude.div(-1600)).mul(this.haze.add(0.25))
    const scattering = vec3(0.037, 0.124, 0.32).mul(column)
    const sky = scattering.negate().exp().oneMinus().mul(rayleighPhase).mul(0.66)
    const zenith = sky.mul(mix(vec3(1), vec3(0.53, 0.7, 0.94), warmth))
    const forward = smoothstep(-0.5, 1, mu)
    const sunset = mix(vec3(0.64, 0.275, 0.202), vec3(1.56, 0.485, 0.105), forward)
    const night = smoothstep(-0.14, -0.02, direction.y).oneMinus()
    const horizonColor = mix(mix(vec3(0.56, 0.75, 1.03), sunset, warmth), vec3(0.18, 0.3, 0.57), night)
    const band = exp(up.mul(-11).div(aerosol.add(0.8)))
    const belt = exp(up.sub(0.083).pow2().mul(-190)).mul(warmth)
    const horizon = mix(zenith, horizonColor, band).add(vec3(0.081, 0.014, 0.018).mul(belt))
    const mie = miePhase.mul(aerosol).mul(0.11).mul(lightColor)
    const disc = smoothstep(0.999979, 0.999992, mu).mul(10)
    const aureole = exp(mu.sub(1).mul(145)).mul(this.refinement).mul(0.72)
    return horizon.mul(day).add(mie.add(lightColor.mul(disc.add(aureole))).mul(direct))
  }

  air(dir: V3, meters: F, surface: V3) {
    const { direction, day, lightColor } = this.sun
    const mid = this.viewer.origin.y.add(dir.y.mul(meters).mul(0.5)).max(0)
    const molecular = exp(mid.div(-8400))
    const dust = exp(mid.div(-1950)).mul(this.haze)
    const mu = clamp(dot(dir, direction), -1, 1)
    const extinction = molecular.mul(0.00002).add(dust.mul(0.00012))
    const transmittance = exp(extinction.mul(meters).negate())
    const tint = vec3(0.212, 0.32, 0.536).mul(mu.mul(mu).mul(0.13).add(0.87))
    const glow = phaseHG(mu, 0.68).mul(0.062).mul(lightColor)
    const airLight = tint.add(glow).mul(day)
    const far = smoothstep(24000, 53000, meters)
    return mix(mix(airLight, surface, transmittance), this.sky(dir), far)
  }
}
