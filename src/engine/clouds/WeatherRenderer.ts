import { DataTexture, DataUtils, HalfFloatType, LinearFilter, RGBAFormat, Vector3 } from 'three/webgpu'
import { uniform } from 'three/tsl'
import type { CloudSettings } from '../../weather'
import { verticalSample, type CloudProfile } from '../../weather/cloudLayer'
import type { Quality } from '../../stores/simulation'

export const qualityLevels = {
  low: { scale: 0.25, steps: 16, light: 2, shadow: 0 },
  medium: { scale: 0.5, steps: 32, light: 4, shadow: 2 },
  high: { scale: 0.8, steps: 64, light: 6, shadow: 5 },
}

const samples = 256

// One short vertical lookup shared by cloud rays, light rays and terrain shadows.
// A single pass over the volume keeps the step budget independent of layer count.
export class WeatherRenderer {
  private last?: CloudProfile | null
  private readonly data = new Uint16Array(samples * 4)
  readonly column = new DataTexture(this.data, samples, 1, RGBAFormat, HalfFloatType)
  readonly base = uniform(1200)
  readonly depth = uniform(1200)
  readonly coverage = uniform(0.9)
  readonly density = uniform(1)
  readonly drift = uniform(new Vector3())
  readonly evolution = uniform(0)
  readonly steps = uniform(32)
  readonly lightSteps = uniform(4)
  readonly shadowSteps = uniform(2)

  constructor() {
    this.column.minFilter = this.column.magFilter = LinearFilter
    this.column.needsUpdate = true
  }

  private fill(profile: CloudProfile | null) {
    if (this.last === profile) return
    this.last = profile
    const half = DataUtils.toHalfFloat
    for (let i = 0; i < samples; i++) {
      const slice =
        profile &&
        verticalSample(profile, profile.base + ((profile.top - profile.base) * (i + 0.5)) / samples)
      // R = fraction of maximum cover, G = humidity scaling (neutral when missing).
      // BA = integrated horizontal displacement in metres.
      this.data[i * 4] = half(profile && slice ? slice.cover / (profile.peakCover || 1) : 1)
      this.data[i * 4 + 1] = half(slice?.humidity == null ? 1 : 0.65 + (0.5 * slice.humidity) / 100)
      this.data[i * 4 + 2] = half(slice?.x ?? 0)
      this.data[i * 4 + 3] = half(slice?.z ?? 0)
    }
    this.column.needsUpdate = true
  }

  update(
    settings: CloudSettings,
    dt: number,
    quality: Quality,
    shadow: boolean,
    profile: CloudProfile | null = null,
    elapsedHours = 0,
  ) {
    const { base, top, coverage, density, windDirection, windSpeed } = settings
    const reset = this.last && !profile
    this.fill(profile)
    this.base.value = profile?.base ?? base
    this.depth.value = Math.max(1, (profile?.top ?? top) - this.base.value)
    this.coverage.value = (profile?.peakCover ?? coverage) / 100
    this.density.value = density
    if (profile || reset) {
      this.drift.value.set(0, 0, 0)
      this.evolution.value = elapsedHours * 0.09
    }
    if (!profile) {
      const angle = (windDirection * Math.PI) / 180
      this.drift.value.x -= dt * windSpeed * Math.sin(angle)
      this.drift.value.z += dt * windSpeed * Math.cos(angle)
      this.evolution.value += dt * 0.003
    }
    const q = qualityLevels[quality]
    this.steps.value = q.steps
    this.lightSteps.value = q.light
    this.shadowSteps.value = shadow ? q.shadow : 0
    return q.scale
  }

  dispose() {
    this.column.dispose()
  }
}
