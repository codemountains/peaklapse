import { Vector3 } from 'three/webgpu'
import { uniform } from 'three/tsl'
import type { CloudSettings } from '../../weather'
import type { Quality } from '../../stores/simulation'

export const qualityLevels = {
  low: { scale: 0.25, steps: 16, light: 2, shadow: 0 },
  medium: { scale: 0.5, steps: 32, light: 4, shadow: 2 },
  high: { scale: 0.8, steps: 64, light: 6, shadow: 5 },
}

// Only rendering parameters and accumulated displacement live on the GPU.
// A direction is meteorological (from), clockwise from geographic north.
export class WeatherRenderer {
  readonly base = uniform(1200)
  readonly depth = uniform(1200)
  readonly coverage = uniform(0.9)
  readonly density = uniform(1)
  readonly drift = uniform(new Vector3())
  readonly evolution = uniform(0)
  readonly steps = uniform(32)
  readonly lightSteps = uniform(4)
  readonly shadowSteps = uniform(2)

  update(settings: CloudSettings, dt: number, quality: Quality, shadow: boolean) {
    const { base, top, coverage, density, windDirection, windSpeed } = settings
    this.base.value = base
    this.depth.value = Math.max(1, top - base)
    this.coverage.value = coverage / 100
    this.density.value = density
    const angle = (windDirection * Math.PI) / 180
    this.drift.value.x -= dt * windSpeed * Math.sin(angle)
    this.drift.value.z += dt * windSpeed * Math.cos(angle)
    this.evolution.value += dt * 0.003
    const q = qualityLevels[quality]
    this.steps.value = q.steps
    this.lightSteps.value = q.light
    this.shadowSteps.value = shadow ? q.shadow : 0
    return q.scale
  }
}
