import { geoToWorld } from '../utils/geo'
import { estimateProfile, verticalSample, type CloudProfile } from './cloudLayer'
import { sampleForecast, windOffsets } from './interpolate'
import type { ForecastSeries } from './openMeteo'

export interface ForecastCell {
  x: number
  z: number
  sample: ForecastSeries['hours'][number]
  profile: CloudProfile | null
}

type Column = ForecastCell & { profile: CloudProfile }

export interface WeatherField {
  rows: Column[][]
  west: number
  east: number
  north: number
  south: number
  base: number
  top: number
  peakCover: number
  count: number
}

export function forecastCell(
  sample: ForecastCell['sample'],
  origin: ForecastSeries['origin'],
  offsets?: ReturnType<typeof windOffsets>,
): ForecastCell {
  const { x, z } = geoToWorld(sample.lat, sample.lon, 0, origin)
  const profile = estimateProfile(sample.levels, sample.model, origin.elevation, offsets)
  return { x, z, sample, profile }
}

export function cellAt(series: ForecastSeries, index: number): ForecastCell {
  return forecastCell(sampleForecast(series, index), series.origin, windOffsets(series, index))
}

// A missing column is not a clear sky. Keep the original cells for inspection,
// and interpolate only between valid neighbours on each parallel.
export function weatherField(cells: readonly ForecastCell[]): WeatherField | null {
  const valid = cells.filter((c): c is Column => c.profile !== null)
  if (!valid.length) return null
  const byZ = new Map<number, Column[]>()
  for (const cell of valid) {
    const row = byZ.get(cell.z)
    if (row) row.push(cell)
    else byZ.set(cell.z, [cell])
  }
  const rows = [...byZ.values()].sort((a, b) => a[0].z - b[0].z)
  for (const row of rows) row.sort((a, b) => a.x - b.x)
  return {
    rows,
    count: valid.length,
    west: Math.min(...valid.map((c) => c.x)),
    east: Math.max(...valid.map((c) => c.x)),
    north: rows[0][0].z,
    south: rows[rows.length - 1][0].z,
    base: Math.min(...valid.map((c) => c.profile.base)),
    top: Math.max(...valid.map((c) => c.profile.top)),
    peakCover: Math.max(...valid.map((c) => c.profile.peakCover)),
  }
}

interface Neighbour {
  cell: Column
  weight: number
}

// Nested linear interpolation also handles uneven spacing and incomplete rows.
// Clamp each axis at its last valid sample. No wrapping across the mountains.
export function neighbours(field: WeatherField, x: number, z: number): Neighbour[] {
  const result: Neighbour[] = []
  function addRow(row: Column[], weight: number) {
    if (weight <= 0) return
    let i = 0
    while (i < row.length - 1 && row[i].x < x) i++
    const right = row[i]
    if (i === 0 || x >= right.x) result.push({ cell: right, weight })
    else {
      const left = row[i - 1]
      const t = (x - left.x) / (right.x - left.x)
      result.push({ cell: left, weight: weight * (1 - t) }, { cell: right, weight: weight * t })
    }
  }
  const { rows } = field
  let i = 0
  while (i < rows.length - 1 && rows[i][0].z < z) i++
  const south = rows[i]
  if (i === 0 || z >= south[0].z) addRow(south, 1)
  else {
    const north = rows[i - 1]
    const t = (z - north[0].z) / (south[0].z - north[0].z)
    addRow(north, 1 - t)
    addRow(south, t)
  }
  return result
}

// The same world-space weights used to build the cloud volume drive haze and
// particles near the observer. Do not infer a missing accumulation from zero.
export function weatherAt(field: WeatherField, x: number, y: number, z: number) {
  let windX = 0,
    windZ = 0,
    cover = 0,
    haze = 0,
    ceiling = 0
  let temperatureC: number | null = 0,
    precipitationMm: number | null = 0,
    snowfallCm: number | null = 0
  for (const {
    cell: { profile, sample },
    weight,
  } of neighbours(field, x, z)) {
    const slice = verticalSample(profile, y)
    cover += weight * slice.cover
    windX += weight * slice.windX
    windZ += weight * slice.windZ
    haze += weight * (slice.humidity === null ? 1 : 0.55 + 1.6 * (slice.humidity / 100) ** 3)
    ceiling += weight * (profile.layers.at(-1)?.top ?? profile.top)
    if (slice.temperatureC === null) temperatureC = null
    else if (temperatureC !== null) temperatureC += weight * slice.temperatureC
    if (sample.precipitationMm === null) precipitationMm = null
    else if (precipitationMm !== null) precipitationMm += weight * sample.precipitationMm
    if (sample.snowfallCm === null) snowfallCm = null
    else if (snowfallCm !== null) snowfallCm += weight * sample.snowfallCm
  }
  return { windX, windZ, cover, haze, ceiling, temperatureC, precipitationMm, snowfallCm }
}
