import type { Origin, Peak } from '../utils/geo'
import type { ForecastData } from './index'

export type ForecastModel = 'jma_msm' | 'gfs' | 'ecmwf_ifs'
export interface ForecastSeries {
  /** Projection centre and reference elevation, distinct from the provider's grid point. */
  readonly origin: Peak
  readonly model: ForecastModel
  readonly fetchedAt: number
  readonly hours: readonly ForecastData<ForecastModel>[]
  readonly raw: unknown
}

// The series for the summit request is also cells[0]. Cells share one model,
// forecast window and retrieval time, but use their own provider coordinates.
export interface ForecastRegion extends ForecastSeries {
  readonly cells: readonly ForecastSeries[]
  readonly requested: number
  readonly missing: number
}

// Sample roughly 45–55 km across. Keep the query count lower on coarser models.
const grids = {
  jma_msm: { radius: 2, latStep: 0.1, lonStep: 0.125 },
  gfs: { radius: 1, latStep: 0.25, lonStep: 0.25 },
  ecmwf_ifs: { radius: 1, latStep: 0.25, lonStep: 0.25 },
}

function forecastPoints(model: ForecastModel, origin: Origin) {
  const { radius, latStep, lonStep } = grids[model]
  const points = [origin]
  for (let row = radius; row >= -radius; row--) {
    for (let column = -radius; column <= radius; column++) {
      if (row === 0 && column === 0) continue
      points.push({
        lat: Number((origin.lat + row * latStep).toFixed(6)),
        lon: Number((origin.lon + column * lonStep).toFixed(6)),
      })
    }
  }
  return points
}

export const pressureLevels = [850, 800, 700, 600, 500] as const
// The 0.25° IFS open-data product supplies pressure levels, but not 800 hPa.
// Request only supported levels. An unexpected gap in one of them must stay null.
const ifsLevels = pressureLevels.filter((pressure) => pressure !== 800)
export function modelPressureLevels(model: ForecastModel): readonly number[] {
  return model === 'ecmwf_ifs' ? ifsLevels : pressureLevels
}

const modelIds = { jma_msm: 'jma_msm', gfs: 'gfs_global', ecmwf_ifs: 'ecmwf_ifs025' } as const
export const HOUR = 3_600_000
export const FORECAST_HOURS = 7 * 24

// Request at most four days of MSM pressure levels. The actual end varies by
// run and variable and must be determined from the returned profiles.
export function requestedHours(model: ForecastModel) {
  return model === 'jma_msm' ? 4 * 24 : FORECAST_HOURS
}

const levelUnits = {
  geopotential_height: 'm',
  cloud_cover: '%',
  relative_humidity: '%',
  wind_direction: '°',
  wind_speed: 'm/s',
  temperature: '°C',
}
const surfaceUnits = { precipitation: 'mm', snowfall: 'cm', shortwave_radiation: 'W/m²' }

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

function parseHours(
  raw: Record<string, unknown>,
  startMs: number,
  model: ForecastModel,
  lat: number,
  lon: number,
): ForecastData<ForecastModel>[] {
  if (raw.utc_offset_seconds !== 0 || !isRecord(raw.hourly) || !isRecord(raw.hourly_units)) {
    throw new Error('Open-Meteo の予報形式を確認できません')
  }
  const { hourly, hourly_units: units } = raw
  const { time } = hourly
  if (
    !Array.isArray(time) ||
    units.time !== 'iso8601' ||
    !time.length ||
    time.length > requestedHours(model)
  ) {
    throw new Error('予報時刻を確認できません')
  }
  const count = time.length

  // A missing variable is different from a misaligned series or a unit mismatch.
  function read(name: string, unit: string, index: number): number | null {
    const values = hourly[name]
    if (values === undefined) return null
    if (!Array.isArray(values) || values.length !== count || units[name] !== unit) {
      throw new Error(`予報データの件数または単位が不正です（${name}）`)
    }
    const value: unknown = values[index]
    if (value === null) return null
    if (typeof value !== 'number' || !Number.isFinite(value)) {
      throw new Error(`予報値の形式が不正です（${name}）`)
    }
    return value
  }

  return time.map((timestamp, index) => {
    const validAt = new Date(startMs + index * HOUR).toISOString()
    if (timestamp !== validAt.slice(0, 16)) throw new Error('予報の対象時刻が一致しません')
    const surface = (key: keyof typeof surfaceUnits) => read(key, surfaceUnits[key], index)
    return {
      lat,
      lon,
      model,
      validAt,
      levels: modelPressureLevels(model).map((pressureHPa) => {
        const level = (key: keyof typeof levelUnits) =>
          read(`${key}_${pressureHPa}hPa`, levelUnits[key], index)
        return {
          pressureHPa,
          geopotentialHeightM: level('geopotential_height'),
          cloudCoverPct: level('cloud_cover'),
          relativeHumidityPct: level('relative_humidity'),
          windFromDeg: level('wind_direction'),
          windSpeedMs: level('wind_speed'),
          temperatureC: level('temperature'),
        }
      }),
      precipitationMm: surface('precipitation'),
      snowfallCm: surface('snowfall'),
      shortwaveWm2: surface('shortwave_radiation'),
      layer: null,
    }
  })
}

export function parseRegion(
  raw: unknown,
  startMs: number,
  model: ForecastModel,
  requested: number,
  origin: Peak,
  fetchedAt: number,
): ForecastRegion {
  // A saved, single-location response still represents exactly one cell.
  const rows: unknown[] = Array.isArray(raw) ? raw : [raw]
  if (!rows.length || rows.length > requested || !isRecord(rows[0])) {
    throw new Error('予報地点の一覧を確認できません')
  }
  const { radius, latStep, lonStep } = grids[model]
  const byPosition = new Map<string, ForecastSeries>()
  for (const [index, row] of rows.entries()) {
    if (row === null) continue
    if (!isRecord(row)) throw new Error('予報地点の形式を確認できません')
    const { latitude: lat, longitude: lon } = row
    // Nearest-cell selection may shift an outer point by up to half a step.
    // Never substitute a peripheral response for the summit request.
    const limit = index === 0 ? 0.5 : radius + 0.5
    if (
      typeof lat !== 'number' ||
      !Number.isFinite(lat) ||
      typeof lon !== 'number' ||
      !Number.isFinite(lon) ||
      Math.abs(lat - origin.lat) > limit * latStep ||
      Math.abs(lon - origin.lon) > limit * lonStep ||
      (index === 0 && row.location_id !== undefined && row.location_id !== 0)
    ) {
      throw new Error(origin.name + '周辺の予報格子を確認できません')
    }
    const key = `${lat},${lon}`
    if (byPosition.has(key)) continue
    const hours = parseHours(row, startMs, model, lat, lon)
    byPosition.set(key, { origin, model, fetchedAt, hours, raw: row })
  }
  const cells = Array.from(byPosition.values())
  if (cells.some((cell) => cell.hours.length !== cells[0].hours.length)) {
    throw new Error('予報格子の対象期間が一致しません')
  }
  const missing = requested - rows.filter((row) => row !== null).length
  return { ...cells[0], cells, requested, missing }
}

export function isForecastModel(value: string | null): value is ForecastModel {
  return value !== null && Object.hasOwn(modelIds, value)
}

export function forecastQuery(model: ForecastModel, startMs: number, origin: Origin) {
  if (startMs % HOUR !== 0) throw new Error('予報の開始時刻は正時を指定してください')
  const variables = [
    ...modelPressureLevels(model).flatMap((p) =>
      Object.keys(levelUnits).map((name) => `${name}_${p}hPa`),
    ),
    ...Object.keys(surfaceUnits),
  ]
  // Use the same UTC origin for every model, independent of API day defaults.
  const points = forecastPoints(model, origin)
  const params = new URLSearchParams({
    latitude: points.map((p) => p.lat).join(','),
    longitude: points.map((p) => p.lon).join(','),
    cell_selection: 'nearest',
    // Avoid downscaling the same forecast cell to different terrain heights.
    elevation: points.map(() => 'nan').join(','),
    timezone: 'GMT',
    start_hour: new Date(startMs).toISOString().slice(0, 16),
    end_hour: new Date(startMs + (requestedHours(model) - 1) * HOUR).toISOString().slice(0, 16),
    wind_speed_unit: 'ms',
    hourly: variables.join(','),
    models: modelIds[model],
  })
  // Up to 14 days per call per ten variables and location. Use integer tenths.
  return { params, requested: points.length, tenths: points.length * Math.max(10, variables.length) }
}
