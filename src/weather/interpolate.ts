import type { ForecastData, PressureLevel } from './index'
import { HOUR, type ForecastModel, type ForecastSeries } from './openMeteo'

type Hour = ForecastData<ForecastModel>
interface Vector {
  x: number
  z: number
}

export function windVector(level: PressureLevel): Vector | null {
  const { windSpeedMs: speed, windFromDeg: direction } = level
  if (
    speed === null ||
    !Number.isFinite(speed) ||
    speed < 0 ||
    direction === null ||
    !Number.isFinite(direction) ||
    direction < 0 ||
    direction > 360
  )
    return null
  const angle = (direction * Math.PI) / 180
  return { x: -speed * Math.sin(angle), z: speed * Math.cos(angle) }
}

function blend(a: number | null, b: number | null, t: number) {
  return a === null || b === null ? null : a + t * (b - a)
}

function blendLevel(a: PressureLevel, b: PressureLevel, t: number): PressureLevel {
  const u = windVector(a)
  const v = windVector(b)
  const speed = u && v ? { x: u.x + (v.x - u.x) * t, z: u.z + (v.z - u.z) * t } : null
  const magnitude = speed && Math.hypot(speed.x, speed.z)
  return {
    pressureHPa: a.pressureHPa,
    geopotentialHeightM: blend(a.geopotentialHeightM, b.geopotentialHeightM, t),
    cloudCoverPct: blend(a.cloudCoverPct, b.cloudCoverPct, t),
    relativeHumidityPct: blend(a.relativeHumidityPct, b.relativeHumidityPct, t),
    temperatureC: blend(a.temperatureC, b.temperatureC, t),
    windSpeedMs: magnitude !== null && magnitude < 1e-6 ? 0 : magnitude,
    windFromDeg:
      speed && magnitude !== null
        ? magnitude < 1e-6
          ? 0
          : ((Math.atan2(-speed.x, speed.z) * 180) / Math.PI + 360) % 360
        : null,
  }
}

/** A display sample, never written back to the source. Keep hourly accumulations
 * in their actual interval (t-1h, t], without inventing fractional rainfall. */
export function sampleForecast(series: ForecastSeries, index: number): Hour {
  const i = Math.floor(index)
  const a = series.hours[i]
  const t = index - i
  if (t === 0) return a
  const b = series.hours[i + 1]
  return {
    ...b,
    validAt: new Date(Date.parse(a.validAt) + Math.round(t * HOUR)).toISOString(),
    levels: a.levels.map((level, j) => blendLevel(level, b.levels[j], t)),
  }
}

// The provider keeps pressure levels in the same order throughout a series.
// Integrate linear wind vectors from the start of this series, independent of
// the order of scrubbing. Use 30 seconds of motion per forecast hour to keep
// playback legible. Do not extrapolate across gaps in wind data.
export function windOffsets(series: ForecastSeries, index: number): Vector[] {
  return series.hours[0].levels.map((_, j) => {
    const offset = { x: 0, z: 0 }
    for (let i = 0; i < index; i++) {
      const u = windVector(series.hours[i].levels[j])
      const v = windVector(series.hours[i + 1].levels[j])
      if (!u || !v) continue
      const t = Math.min(1, index - i)
      offset.x += 30 * t * (u.x + ((v.x - u.x) * t) / 2)
      offset.z += 30 * t * (u.z + ((v.z - u.z) * t) / 2)
    }
    return offset
  })
}
