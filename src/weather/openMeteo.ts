import { yari } from '../utils/geo'
import type { ForecastData } from './index'

export type ForecastModel = 'jma_msm' | 'gfs' | 'ecmwf_ifs'
export interface ForecastSeries {
  readonly model: ForecastModel
  readonly fetchedAt: number
  readonly hours: readonly ForecastData<ForecastModel>[]
  readonly raw: unknown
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
export const FORECAST_HOURS = 24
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

function parseHours(raw: unknown, startMs: number, model: ForecastModel): ForecastData<ForecastModel>[] {
  if (
    !isRecord(raw) ||
    raw.utc_offset_seconds !== 0 ||
    !isRecord(raw.hourly) ||
    !isRecord(raw.hourly_units)
  ) {
    throw new Error('Open-Meteo の予報形式を確認できません')
  }
  const { hourly, hourly_units: units } = raw
  const { time } = hourly
  if (units.time !== 'iso8601' || !Array.isArray(time) || time.length !== FORECAST_HOURS) {
    throw new Error('24時間分の予報時刻を確認できません')
  }

  // A missing variable is different from a misaligned series or a unit mismatch.
  function read(name: string, unit: string, index: number): number | null {
    const values = hourly[name]
    if (values === undefined) return null
    if (!Array.isArray(values) || values.length !== FORECAST_HOURS || units[name] !== unit) {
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
      ...yari,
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

export class OpenMeteoWeatherProvider {
  async load(model: ForecastModel, startMs: number, signal: AbortSignal): Promise<ForecastSeries> {
    if (startMs % HOUR !== 0) throw new Error('予報の開始時刻は正時を指定してください')
    const variables = [
      ...modelPressureLevels(model).flatMap((p) =>
        Object.keys(levelUnits).map((name) => `${name}_${p}hPa`),
      ),
      ...Object.keys(surfaceUnits),
    ]
    // Explicit UTC boundaries keep the same 24 valid times across a model switch at the hour.
    const params = new URLSearchParams({
      latitude: String(yari.lat),
      longitude: String(yari.lon),
      timezone: 'GMT',
      start_hour: new Date(startMs).toISOString().slice(0, 16),
      end_hour: new Date(startMs + (FORECAST_HOURS - 1) * HOUR).toISOString().slice(0, 16),
      wind_speed_unit: 'ms',
      hourly: variables.join(','),
      models: modelIds[model],
    })
    const response = await fetch(`https://api.open-meteo.com/v1/forecast?${params}`, {
      signal,
      cache: 'no-store',
    })
    if (!response.ok) throw new Error(`Open-Meteo から予報を取得できません（HTTP ${response.status}）`)
    const raw: unknown = await response.json()
    signal.throwIfAborted()
    const hours = parseHours(raw, startMs, model)
    return { model, fetchedAt: Date.now(), hours, raw }
  }
}
