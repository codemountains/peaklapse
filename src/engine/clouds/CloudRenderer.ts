import type { Node } from 'three/webgpu'
import {
  Break,
  Fn,
  If,
  Loop,
  clamp,
  dot,
  exp,
  float,
  int,
  max,
  min,
  mix,
  rtt,
  screenCoordinate,
  smoothstep,
  texture,
  vec3,
  vec4,
} from 'three/tsl'
import { phaseHG, type AtmosphereRenderer } from '../atmosphere/AtmosphereRenderer'
import type { CameraRay } from '../nodes/CameraRay'
import { cloudDensity, heightFraction } from './CloudDensity'
import type { CloudNoise } from './CloudNoise'
import type { WeatherRenderer } from './WeatherRenderer'

type V3 = Node<'vec3'>
type F = Node<'float'>

// Integrate towards the light with exponentially increasing spacing. Reusing the
// low frequency field preserves the correlation with ground shadows.
function opticalDepth(w: WeatherRenderer, noise: CloudNoise, origin: V3, light: V3) {
  const distance = float(0).toVar()
  const thickness = float(0).toVar()
  const ds = float(42).toVar()
  Loop(int(w.lightSteps), () => {
    distance.addAssign(ds)
    const p = origin.add(light.mul(distance))
    thickness.addAssign(cloudDensity(w, noise, p, false).mul(ds))
    ds.mulAssign(1.64)
  })
  return thickness.mul(0.012)
}

export class CloudRenderer {
  readonly buffer: ReturnType<typeof rtt>

  constructor(
    viewer: CameraRay,
    viewZ: F,
    atmosphere: AtmosphereRenderer,
    w: WeatherRenderer,
    noise: CloudNoise,
  ) {
    const { sun } = atmosphere
    const march = Fn(() => {
      const { dir, cosine } = viewer.evaluate()
      const eye = viewer.origin
      // Avoid singularities for horizontal rays inside the layer. Clip against
      // view-Z projected onto the *ray*, including the corners of the image.
      const dy = dir.y.abs().lessThan(0.00001).select(float(0.00001), dir.y)
      const d0 = w.base.sub(eye.y).div(dy)
      const d1 = w.base.add(w.depth).sub(eye.y).div(dy)
      const start = min(d0, d1).max(0)
      // Dense cloud fields need fewer distant samples. For broken weather at
      // grazing incidence, taper to the atmosphere instead of undersampling
      // thin wisps inside an entire 47 km interval.
      const range = mix(16800, 47000, smoothstep(0.52, 0.89, w.coverage))
      const limit = max(d0, d1).min(range).min(viewZ.negate().div(cosine))
      const colour = vec3(0).toVar()
      const trans = float(1).toVar()
      const jitter = texture(noise.blue, screenCoordinate.div(128), 0).r
      If(limit.greaterThan(start).and(w.coverage.greaterThan(0)).and(w.density.greaterThan(0)), () => {
        const mu = clamp(dot(dir, sun.direction), -1, 1)
        const phase = phaseHG(mu, 0.65).mul(0.32).add(phaseHG(mu, -0.22).mul(0.34)).add(0.47)
        const lightTint = mix(sun.lightColor, vec3(1, 0.91, 0.83), 0.31)
          .mul(sun.direct)
          .mul(phase)
        const horizon = atmosphere.sky(dir)
        const length = limit.sub(start)
        // Non-linear partition: spend extra samples close to a viewer in fog.
        const bias = smoothstep(1500, 9000, length).mul(0.8)
        const inv = w.steps.reciprocal()
        Loop(int(w.steps), ({ i }) => {
          If(trans.lessThan(0.009), () => {
            Break()
          })
          const t = float(i).mul(inv)
          const t0 = t.mul(mix(1, t, bias))
          const dt = inv.mul(mix(1, t.mul(2).add(inv), bias))
          const d = start.add(length.mul(t0.add(jitter.mul(dt))))
          const p = eye.add(dir.mul(d))
          const visibility = smoothstep(range.mul(0.73), range, d).oneMinus()
          const density = cloudDensity(w, noise, p, true).mul(visibility).toVar()
          If(density.greaterThan(0.001), () => {
            const attenuation = exp(density.mul(dt).mul(length).mul(-0.0097))
            const depth = opticalDepth(w, noise, p, sun.direction)
            const sunlight = exp(depth.negate())
              .mul(0.66)
              .add(exp(depth.mul(-0.24)).mul(0.135))
            const h = heightFraction(w, p)
            const ambient = mix(vec3(0.038, 0.063, 0.105), vec3(0.198, 0.263, 0.395), h.mul(h)).mul(
              sun.day,
            )
            const powder = exp(density.mul(-4)).oneMinus().mul(0.24).add(0.76)
            const lit = ambient.add(lightTint.mul(sunlight).mul(powder))
            const mist = vec3(0.32, 0.43, 0.61).mul(sun.day)
            const local = mix(mist, lit, exp(d.mul(-0.000033).mul(atmosphere.haze)))
            const radiance = mix(local, horizon, smoothstep(17000, 46500, d))
            colour.addAssign(radiance.mul(trans).mul(attenuation.oneMinus()))
            trans.mulAssign(attenuation)
          })
        })
      })
      return vec4(colour, trans)
    })()
    this.buffer = rtt(march, null, null, { depthBuffer: false, resolutionScale: 0.5 })
  }

  dispose() {
    this.buffer.dispose()
  }
}
