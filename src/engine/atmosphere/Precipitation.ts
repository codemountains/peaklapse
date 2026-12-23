import { Vector3, type Node } from 'three/webgpu'
import { clamp, dot, exp, float, If, mix, smoothstep, uniform, vec3 } from 'three/tsl'

type V3 = Node<'vec3'>
type F = Node<'float'>

function valid(n: number | null): n is number {
  return n !== null && Number.isFinite(n) && n >= 0
}

// Sample a moving world-space particle grid on a shell around the camera.
// Project each nearby centre onto the ray's tangent plane, fading particles
// out as they move through the shell. No particle history or depth writes.
function particles(
  eye: V3,
  dir: V3,
  meters: F,
  top: F,
  velocity: V3,
  time: F,
  radius: number,
  snow: boolean,
) {
  const size = snow ? 0.23 : 0.2
  const p = eye.add(dir.mul(radius)).sub(velocity.mul(time)).div(size)
  const seed = p
    .floor()
    .mul(vec3(0.1031, 0.103, 0.0973))
    .fract()
  const h = seed.add(dot(seed, seed.yxz.add(33.33)))
  const random = h.xxy.add(h.yxx).mul(h.zyx).fract()
  const delta = p.fract().sub(random.mul(0.66).add(0.17))
  const along = dot(delta, dir)
  const offset = delta.sub(dir.mul(along))
  const fade = smoothstep(0.06, 0.28, along.abs()).oneMinus()
  const distance = float(radius).sub(along.mul(size))
  const height = eye.y.add(dir.y.mul(distance))
  const visible = smoothstep(0, 0.4, meters.sub(distance)).mul(smoothstep(0, 12, top.sub(height)))
  let shape
  if (snow) {
    const width = random.x.mul(0.045).add(0.042)
    shape = smoothstep(0.012, width, offset.length()).oneMinus()
  } else {
    // Distance to the projected motion-blur segment. A drop moving towards
    // the camera appears as a dot, even with strong wind.
    const axis = velocity.sub(dir.mul(dot(velocity, dir)))
    const t = clamp(dot(offset, axis).div(dot(axis, axis).max(0.0001)), -0.055, 0.055)
    shape = smoothstep(0, 0.036, offset.sub(axis.mul(t)).length()).oneMinus()
  }
  return visible.mul(fade).mul(shape)
}

export class Precipitation {
  readonly rain = uniform(0)
  readonly snow = uniform(0)
  readonly extinction = uniform(0)
  private readonly phase = uniform(0)
  private readonly top = uniform(0)
  private readonly wind = uniform(new Vector3())

  update(
    precipitationMm: number | null,
    snowfallCm: number | null,
    phaseSeconds: number,
    topM: number,
    windX: number,
    windZ: number,
  ) {
    // Open-Meteo uses 0.7 cm of snow per mm of water. With unknown snowfall,
    // represent the total as a veil only, since the phase is unknown.
    const snow = valid(snowfallCm) ? snowfallCm / 0.7 : 0
    const total = valid(precipitationMm) ? Math.max(precipitationMm, snow) : snow
    const liquid = valid(snowfallCm) ? Math.max(0, total - snow) : 0
    // Discard round-off from water-equivalent conversion before activating the rain branch.
    this.rain.value = liquid > 0.000001 ? Math.min(1, Math.sqrt(liquid / 4)) : 0
    this.snow.value = Math.min(1, Math.sqrt(snow / 3))
    this.extinction.value = Math.min(0.001, (Math.sqrt(total) + Math.sqrt(snow)) * 0.00012)
    this.phase.value = phaseSeconds
    this.top.value = topM
    this.wind.value.set(windX, 0, windZ).clampLength(0, 9)
  }

  apply(background: V3, eye: V3, dir: V3, meters: F, day: F) {
    const result = background.toVar()
    If(this.extinction.greaterThan(0), () => {
      // Length of the camera-to-terrain segment below the precipitation ceiling.
      const dy = dir.y.abs().lessThan(0.000001).select(float(0.000001), dir.y)
      const crossing = clamp(this.top.sub(eye.y).div(dy), 0, meters)
      const path = dy.lessThan(0).select(meters.sub(crossing), crossing)
      const veil = exp(path.mul(this.extinction).negate()).oneMinus().mul(0.84)
      const overcast = vec3(0.39, 0.46, 0.54).mul(day)
      result.assign(mix(result, overcast, veil))

      // Visual motion is slowed for accelerated forecast playback.
      const field = (snow: boolean) => {
        const velocity = this.wind.mul(snow ? 0.16 : 0.3).add(vec3(0, snow ? -0.42 : -1.9, 0))
        const near = particles(eye, dir, meters, this.top, velocity, this.phase, 4, snow)
        const far = particles(eye, dir, meters, this.top, velocity, this.phase, 9, snow)
        return near.add(far.mul(0.68)).min(1)
      }
      If(this.top.greaterThan(eye.y).and(this.rain.greaterThan(0)), () => {
        const opacity = field(false).mul(this.rain).mul(0.44)
        result.assign(mix(result, vec3(0.75, 0.85, 1).mul(day), opacity))
      })
      If(this.top.greaterThan(eye.y).and(this.snow.greaterThan(0)), () => {
        const opacity = field(true).mul(this.snow).mul(0.84)
        result.assign(mix(result, vec3(1.15, 1.23, 1.34).mul(day), opacity))
      })
    })
    return result
  }
}
