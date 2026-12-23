import type { CloudSettings, PressureLevel } from './index'
import { pressureLevels } from './openMeteo'
import { peaks } from '../utils/geo'

const summitM = peaks.find((peak) => peak.name === '槍ヶ岳')!.elevation

export interface ForecastLayer extends CloudSettings {
  pressureHPa: number
  sampleHeightM: number
}

/** Draw one representative layer. The bounds are estimates, not cloud observations. */
export function estimateClouds(levels: readonly PressureLevel[]): ForecastLayer | null {
  const profile: { height: number; cover: number; level: PressureLevel }[] = []
  for (const pressure of pressureLevels) {
    const level = levels.find((item) => item.pressureHPa === pressure)
    if (!level) return null
    const { geopotentialHeightM: height, cloudCoverPct: cover } = level
    // A missing level could conceal either a cloud or a gap between two layers.
    if (height === null || !Number.isFinite(height) || height <= (profile.at(-1)?.height ?? 0))
      return null
    if (cover === null || !Number.isFinite(cover) || cover < 0 || cover > 100) return null
    profile.push({ height, cover, level })
  }
  const last = profile.length - 1
  if (profile[0].height > summitM || profile[last].height < summitM) return null

  // Ignore traces when choosing between layers, but preserve weak cloud if that's all there is.
  const threshold = Math.min(20, Math.max(...profile.map((item) => item.cover)))
  let nearest = -1
  let distance = Infinity
  for (const [i, { height, cover }] of profile.entries()) {
    const delta = Math.abs(height - summitM)
    if (cover >= threshold && delta < distance) {
      nearest = i
      distance = delta
    }
  }
  const { cover, level } = profile[nearest]
  const { windFromDeg, windSpeedMs } = level
  if (windFromDeg === null || !Number.isFinite(windFromDeg) || windFromDeg < 0 || windFromDeg > 360)
    return null
  if (windSpeedMs === null || !Number.isFinite(windSpeedMs) || windSpeedMs < 0) return null

  // Stop at gaps. Extend the outermost samples by half their local spacing.
  let low = nearest
  let high = nearest
  if (cover > 0) {
    while (low > 0 && profile[low - 1].cover >= threshold) low--
    while (high < last && profile[high + 1].cover >= threshold) high++
  }
  const halfGap = (i: number) => (profile[i + 1].height - profile[i].height) / 2
  return {
    pressureHPa: level.pressureHPa,
    sampleHeightM: profile[nearest].height,
    base: Math.max(0, profile[low].height - halfGap(Math.max(0, low - 1))),
    top: profile[high].height + halfGap(Math.min(last - 1, high)),
    coverage: cover,
    windDirection: windFromDeg,
    windSpeed: windSpeedMs,
    density: 1,
  }
}
