import { Data3DTexture, DataUtils, HalfFloatType, LinearFilter, Vector2, Vector3 } from 'three/webgpu'
import { uniform } from 'three/tsl'
import type { CloudSettings } from '../../weather'
import { verticalSample } from '../../weather/cloudLayer'
import { neighbours, type WeatherField } from '../../weather/spatial'
import type { Quality } from '../../stores/simulation'

export const qualityLevels = {
  low: { scale: 0.25, steps: 16, light: 2, shadow: 0 },
  medium: { scale: 0.5, steps: 32, light: 4, shadow: 2 },
  high: { scale: 0.8, steps: 64, light: 6, shadow: 5 },
}

// In texture order: altitude, east, south. 20 east-west intervals accommodate
// both quarters (MSM) and the observed 3:2 spacing of the two GFS intervals.
// The texture is a resampling of the forecast, not extra forecast points.
const heights = 128,
  east = 21,
  south = 9
const stride = heights * 4

// Half floats saturate at 65,504. At 30 seconds of drift per hour even a
// 14 m/s wind exceeds that in a week. A power-of-two scale retains the same
// relative precision and fits 167 hours of sustained 200 m/s wind.
export const metresPerDriftUnit = 16

export class WeatherRenderer {
  private last?: WeatherField | null
  private readonly data = new Uint16Array(stride * east * south)
  private columns = new Float32Array(0)
  readonly volume = new Data3DTexture(this.data, heights, east, south)
  readonly origin = uniform(new Vector2())
  readonly scale = uniform(new Vector2())
  readonly base = uniform(1200)
  readonly depth = uniform(1200)
  readonly lower = uniform(1200)
  readonly upper = uniform(2400)
  readonly coverage = uniform(0.9)
  readonly density = uniform(1)
  readonly drift = uniform(new Vector3())
  readonly evolution = uniform(0)
  readonly steps = uniform(32)
  readonly lightSteps = uniform(4)
  readonly shadowSteps = uniform(2)

  constructor() {
    this.volume.type = HalfFloatType
    this.volume.minFilter = this.volume.magFilter = LinearFilter
  }

  private fill(field: WeatherField | null) {
    if (this.last === field) return
    this.last = field
    this.volume.needsUpdate = true
    if (!field) {
      // Neutral multiplier for the developer's homogeneous mock.
      const one = DataUtils.toHalfFloat(1)
      this.data.fill(0)
      for (let i = 0; i < this.data.length; i += 4) this.data[i] = this.data[i + 1] = one
      return
    }
    const width = field.east - field.west
    const length = field.south - field.north
    this.scale.value.set(
      width ? (east - 1) / (east * width) : 0,
      length ? (south - 1) / (south * length) : 0,
    )
    this.origin.value.set(
      0.5 / east - field.west * this.scale.value.x,
      0.5 / south - field.north * this.scale.value.y,
    )

    // Sample each actual column only once on common MSL heights. Premultiply
    // displacement by cover so dry neighbours cannot drag a cloudy edge.
    const cells = field.rows.flat()
    if (this.columns.length < cells.length * stride)
      this.columns = new Float32Array(cells.length * stride)
    const columns = this.columns
    let first = heights,
      last = -1
    for (const [j, { profile }] of cells.entries()) {
      for (let i = 0; i < heights; i++) {
        const y = field.base + ((field.top - field.base) * (i + 0.5)) / heights
        const slice = verticalSample(profile, y)
        const ratio = slice.cover / (field.peakCover || 1)
        if (ratio > 0) {
          first = Math.min(first, i)
          last = Math.max(last, i)
        }
        const k = j * stride + i * 4
        columns[k] = ratio
        columns[k + 1] = slice.humidity === null ? 1 : 0.65 + 0.005 * slice.humidity
        columns[k + 2] = (ratio * slice.x) / metresPerDriftUnit
        columns[k + 3] = (ratio * slice.z) / metresPerDriftUnit
      }
    }
    // Restrict the ray budget to the union of occupied heights. A half texel
    // on either side of the outer slices preserves trilinear interpolation.
    const step = (field.top - field.base) / heights
    this.lower.value = last < 0 ? field.base : field.base + Math.max(0, first - 0.5) * step
    this.upper.value = last < 0 ? field.top : field.base + Math.min(heights, last + 1.5) * step
    // Trilinear filtering in the shader then needs only one 3D lookup, also
    // for self-shadowing and terrain shadows. Clamp-to-edge outside the area.
    for (let r = 0; r < south; r++) {
      const z = field.north + (length * r) / (south - 1)
      for (let c = 0; c < east; c++) {
        const x = field.west + (width * c) / (east - 1)
        const weights = neighbours(field, x, z).map(({ cell, weight }) => ({
          offset: cells.indexOf(cell) * stride,
          weight,
        }))
        const start = (r * east + c) * stride
        for (let k = 0; k < stride; k++) {
          let value = 0
          for (let j = 0; j < weights.length; j++)
            value += columns[weights[j].offset + k] * weights[j].weight
          this.data[start + k] = DataUtils.toHalfFloat(value)
        }
      }
    }
  }

  update(
    settings: CloudSettings,
    dt: number,
    quality: Quality,
    shadow: boolean,
    field: WeatherField | null = null,
    elapsedHours = 0,
  ) {
    const { base, top, coverage, density, windDirection, windSpeed } = settings
    const reset = this.last && !field
    this.fill(field)
    this.base.value = field?.base ?? base
    this.depth.value = Math.max(1, (field?.top ?? top) - this.base.value)
    this.coverage.value = (field?.peakCover ?? coverage) / 100
    this.density.value = field ? 1 : density
    if (field || reset) {
      this.drift.value.set(0, 0, 0)
      this.evolution.value = elapsedHours * 0.09
    }
    if (!field) {
      this.lower.value = base
      this.upper.value = top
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
    this.volume.dispose()
  }
}
