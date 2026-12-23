import type { CloudSettings, PressureLevel } from './index'
import { modelPressureLevels, type ForecastModel } from './openMeteo'
import { windVector } from './interpolate'
import { peaks } from '../utils/geo'

const summitM = peaks.find((peak) => peak.name === '槍ヶ岳')!.elevation

export interface ForecastLayer extends CloudSettings {
  pressureHPa: number
  sampleHeightM: number
}

interface Band {
  pressureHPa: number
  height: number
  cover: number
  humidity: number | null
  driftX: number
  driftZ: number
  wind: { x: number; z: number }
  level: PressureLevel
}

export interface CloudProfile {
  bands: Band[]
  base: number
  top: number
  peakCover: number
  layers: ForecastLayer[]
  representative: ForecastLayer
}

/** Group adjacent cloudy samples for the UI. The renderer still uses every
 * pressure surface, including samples within a continuous cloud bank. */
export function estimateProfile(
  levels: readonly PressureLevel[],
  model: ForecastModel,
  offsets?: readonly { x: number; z: number }[],
): CloudProfile | null {
  const bands: Band[] = []
  for (const pressureHPa of modelPressureLevels(model)) {
    const index = levels.findIndex((l) => l.pressureHPa === pressureHPa)
    const level = levels[index]
    const wind = level && windVector(level)
    if (!wind) return null
    const { geopotentialHeightM: height, cloudCoverPct: cover, relativeHumidityPct: humidity } = level
    if (height === null || !Number.isFinite(height) || height <= (bands.at(-1)?.height ?? 0)) return null
    if (cover === null || !Number.isFinite(cover) || cover < 0 || cover > 100) return null
    bands.push({
      pressureHPa,
      height,
      cover,
      humidity,
      wind,
      level,
      driftX: offsets?.[index]?.x ?? 0,
      driftZ: offsets?.[index]?.z ?? 0,
    })
  }
  const last = bands.length - 1
  if (bands[0].height > summitM || bands[last].height < summitM) return null
  const halfGap = (i: number) => (bands[i + 1].height - bands[i].height) / 2
  const bottom = (i: number) => Math.max(0, bands[i].height - halfGap(Math.max(0, i - 1)))
  const top = (i: number) => bands[i].height + halfGap(Math.min(i, last - 1))
  const peakCover = Math.max(...bands.map((b) => b.cover))
  const threshold = Math.min(20, peakCover)
  const layers: ForecastLayer[] = []
  const distance = (i: number) => Math.abs(bands[i].height - summitM)
  const describe = (first: number, end: number, nearest: number): ForecastLayer => {
    const b = bands[nearest]
    return {
      base: bottom(first),
      top: top(end),
      pressureHPa: b.pressureHPa,
      sampleHeightM: b.height,
      coverage: b.cover,
      windDirection: b.level.windFromDeg!,
      windSpeed: b.level.windSpeedMs!,
      density: 1,
    }
  }
  let nearest = 0
  for (let i = 0; i <= last; i++) {
    if (distance(i) < distance(nearest)) nearest = i
    if (!peakCover || bands[i].cover < threshold) continue
    const first = i
    let middle = i
    while (i < last && bands[i + 1].cover >= threshold) {
      i++
      if (distance(i) < distance(middle)) middle = i
    }
    layers.push(describe(first, i, middle))
  }
  const representative = layers.length
    ? layers.reduce((a, b) =>
        Math.abs(b.sampleHeightM - summitM) < Math.abs(a.sampleHeightM - summitM) ? b : a,
      )
    : describe(nearest, nearest, nearest)
  return { bands, layers, representative, base: bottom(0), top: top(last), peakCover }
}

// Smooth, bounded interpolation between actual geopotential heights. Leave
// a plateau around each sample so a dry band between decks stays clear.
export function verticalSample(profile: CloudProfile, height: number) {
  const { bands } = profile
  let i = 0
  while (i < bands.length - 2 && bands[i + 1].height < height) i++
  const a = bands[i],
    b = bands[i + 1]
  const t = Math.max(0, Math.min(1, (height - a.height) / (b.height - a.height)))
  const f = Math.max(0, Math.min(1, (t - 0.22) / 0.56))
  const mix = (x: number, y: number, k = t) => x + (y - x) * k
  const mixOptional = (x: number | null, y: number | null) => {
    if (t === 0) return x
    if (t === 1) return y
    return x === null || y === null ? null : mix(x, y)
  }
  const cover = mix(a.cover, b.cover, f * f * (3 - 2 * f))
  // Clear air should not drag the edge of a deck along with a distant jet.
  // Interpolate accumulated displacement in proportion to cloud cover.
  const weight = (1 - t) * a.cover + t * b.cover
  const drift = weight > 0 ? (t * b.cover) / weight : t
  return {
    cover: height < profile.base || height > profile.top ? 0 : cover,
    humidity: mixOptional(a.humidity, b.humidity),
    // Do not extrapolate a pressure-level temperature down to the valley floor.
    temperatureC:
      height < a.height || height > b.height
        ? null
        : mixOptional(a.level.temperatureC, b.level.temperatureC),
    windX: mix(a.wind.x, b.wind.x),
    windZ: mix(a.wind.z, b.wind.z),
    x: mix(a.driftX, b.driftX, drift),
    z: mix(a.driftZ, b.driftZ, drift),
  }
}
