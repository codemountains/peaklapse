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
  private wasForecast = false
  readonly base = uniform(1200)
  readonly depth = uniform(1200)
  readonly coverage = uniform(0.9)
  readonly density = uniform(1)
  readonly drift = uniform(new Vector3())
  readonly evolution = uniform(0)
  readonly steps = uniform(32)
  readonly lightSteps = uniform(4)
  readonly shadowSteps = uniform(2)

  update(
    settings: CloudSettings,
    dt: number,
    quality: Quality,
    shadow: boolean,
    forecastSeconds?: number,
  ) {
    const { base, top, coverage, density, windDirection, windSpeed } = settings
    this.base.value = base
    this.depth.value = Math.max(1, top - base)
    this.coverage.value = coverage / 100
    this.density.value = density
    const angle = (windDirection * Math.PI) / 180
    // Anchor each forecast frame to the same noise origin, independent of playback history.
    // Only the developer presets accumulate displacement in real time.
    if (forecastSeconds !== undefined || this.wasForecast) {
      this.drift.value.set(0, 0, 0)
      this.evolution.value = 0
    }
    this.wasForecast = forecastSeconds !== undefined
    const seconds = forecastSeconds ?? dt
    this.drift.value.x -= seconds * windSpeed * Math.sin(angle)
    this.drift.value.z += seconds * windSpeed * Math.cos(angle)
    this.evolution.value += seconds * 0.003
    const q = qualityLevels[quality]
    this.steps.value = q.steps
    this.lightSteps.value = q.light
    this.shadowSteps.value = shadow ? q.shadow : 0
    return q.scale
  }
}
