export type ModelId = 'jma_msm' | 'ecmwf_ifs' | 'gfs' | 'mock'

export interface ForecastRequest<M extends ModelId = ModelId> {
  readonly lat: number
  readonly lon: number
  readonly validAt: string // ISO 8601 with UTC offset
  readonly model: M
}

export interface PressureLevel {
  readonly pressureHPa: number
  readonly geopotentialHeightM: number | null
  readonly cloudCoverPct: number | null
  readonly relativeHumidityPct: number | null
  readonly windFromDeg: number | null
  readonly windSpeedMs: number | null
  readonly temperatureC: number | null
}

export interface ForecastData<M extends ModelId = ModelId> extends ForecastRequest<M> {
  readonly levels: readonly PressureLevel[]
  readonly precipitationMm: number | null
  readonly snowfallCm: number | null
  readonly shortwaveWm2: number | null
  readonly layer: Readonly<{
    baseM: number
    topM: number
    coverPct: number
    windFromDeg: number
    speedMs: number
  }> | null
}

export interface WeatherProvider<M extends ModelId> {
  getForecast(request: ForecastRequest<M>): Promise<ForecastData<M>>
}

// A single source is selected at the boundary. Missing fields stay null.
const scenarios = {
  clear: [1200, 2400, 0, 295, 5],
  sea: [1200, 2400, 90, 280, 7],
  scattered: [2300, 3600, 40, 247, 12],
  fog: [2500, 3300, 85, 220, 6],
  overcast: [3800, 5000, 100, 300, 11],
} as const

export type WeatherId = keyof typeof scenarios

export class MockWeatherProvider implements WeatherProvider<'mock'> {
  constructor(readonly id: WeatherId) {}

  layer() {
    const [baseM, topM, coverPct, windFromDeg, speedMs] = scenarios[this.id]
    return { baseM, topM, coverPct, windFromDeg, speedMs }
  }

  async getForecast(request: ForecastRequest<'mock'>): Promise<ForecastData<'mock'>> {
    if (request.model !== 'mock') throw new Error('モデルの不一致')
    return Object.freeze({
      ...request,
      layer: Object.freeze(this.layer()),
      levels: Object.freeze([]),
      precipitationMm: null,
      snowfallCm: null,
      shortwaveWm2: null,
    })
  }
}

export interface CloudSettings {
  base: number
  top: number
  coverage: number
  windDirection: number
  windSpeed: number
  density: number
}

export class WeatherDataAdapter {
  static adapt(layer: ForecastData['layer']): CloudSettings | null {
    if (!layer) return null
    return {
      base: layer.baseM,
      top: layer.topM,
      coverage: layer.coverPct,
      windDirection: layer.windFromDeg,
      windSpeed: layer.speedMs,
      density: 1,
    }
  }
}

export function preset(id: WeatherId): CloudSettings {
  return WeatherDataAdapter.adapt(new MockWeatherProvider(id).layer())!
}
