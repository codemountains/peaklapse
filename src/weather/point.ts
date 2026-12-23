import type { ForecastRegion } from './openMeteo'
import { forecastCell, weatherAt, weatherField, type WeatherField } from './spatial'

/** World coordinates in metres. Elevation is above sea level. */
export interface ForecastPoint {
  x: number
  z: number
  elevation: number
}

export interface PointWeather {
  temperatureC: number | null
  windSpeedMs: number | null
  windFromDeg: number | null
  precipitationMm: number | null
  snowfallCm: number | null
  cloudCoverPct: number | null
}

/** Read the same interpolated column as the renderer, even between hours. */
export function pointWeather(field: WeatherField | null, point: ForecastPoint): PointWeather {
  if (!field) {
    return {
      temperatureC: null,
      windSpeedMs: null,
      windFromDeg: null,
      precipitationMm: null,
      snowfallCm: null,
      cloudCoverPct: null,
    }
  }
  const { x, z, elevation } = point
  const local = weatherAt(field, x, elevation, z)
  const speed = Math.hypot(local.windX, local.windZ)
  // +X is east and +Z is south. Report where the wind comes from, unless calm.
  return {
    temperatureC: local.temperatureC,
    windSpeedMs: speed < 1e-6 ? 0 : speed,
    windFromDeg:
      speed < 1e-6 ? null : ((Math.atan2(-local.windX, local.windZ) * 180) / Math.PI + 360) % 360,
    precipitationMm: local.precipitationMm,
    snowfallCm: local.snowfallCm,
    cloudCoverPct: local.cover,
  }
}

export function hourlyWeather(series: ForecastRegion, point: ForecastPoint): PointWeather[] {
  // The graph needs the hourly profiles, without integrating cloud drift on every tick.
  return series.hours.map((_, index) => {
    const field = weatherField(series.cells.map((cell) => forecastCell(cell.hours[index], cell.origin)))
    return pointWeather(field, point)
  })
}
