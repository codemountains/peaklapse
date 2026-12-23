import type { CloudProfile, ForecastLayer } from '../weather/cloudLayer'
import { cellAt, weatherField, type ForecastCell, type WeatherField } from '../weather/spatial'
import {
  OpenMeteoWeatherProvider,
  FORECAST_HOURS,
  HOUR,
  type ForecastModel,
  type ForecastRegion,
} from '../weather/openMeteo'

export { HOUR }
export const LAST_HOUR = FORECAST_HOURS - 1
export const models = { jma_msm: 'JMA MSM', gfs: 'NOAA GFS', ecmwf_ifs: 'ECMWF IFS' } satisfies Record<
  ForecastModel,
  string
>
export const spacingKm = { jma_msm: 11, gfs: 25, ecmwf_ifs: 25 } satisfies Record<ForecastModel, number>
export const resolution = {
  jma_msm: `0.1° · 約${spacingKm.jma_msm} km · 3時間`,
  gfs: `0.25° · 約${spacingKm.gfs} km · 1時間`,
  ecmwf_ifs: `0.25° · 約${spacingKm.ecmwf_ifs} km · 3時間`,
} satisfies Record<ForecastModel, string>

export function currentHour() {
  return Math.floor(Date.now() / HOUR) * HOUR
}

export function japanTime(timestamp: number) {
  const jst = new Date(timestamp + 9 * HOUR)
  return {
    date: jst.toISOString().slice(0, 10),
    minutes: jst.getUTCHours() * 60 + jst.getUTCMinutes(),
  }
}

export interface ForecastWindow {
  model: ForecastModel
  startMs: number
  index: number
  series: ForecastRegion | null
  cells: ForecastCell[]
  field: WeatherField | null
  sample: ForecastCell['sample'] | null
  profile: CloudProfile | null
  layer: ForecastLayer | null
  error: string | null
}

export function forecastFrame(
  model: ForecastModel,
  startMs: number,
  index: number,
  series: ForecastRegion | null = null,
) {
  // Round once to the displayed minute so direct selection and playback agree.
  const minute = Math.round(index * 60)
  index = minute / 60
  const cells = series?.cells.map((cell) => cellAt(cell, index)) ?? []
  // HUD numbers always refer to the grid point returned for Yari. A partial
  // outage there need not stop rendering the surrounding mountain range.
  const sample = cells[0]?.sample ?? null
  const profile = cells[0]?.profile ?? null
  const forecast: ForecastWindow = {
    model,
    startMs,
    index,
    series,
    cells,
    field: weatherField(cells),
    sample,
    profile,
    layer: profile?.representative ?? null,
    error: null,
  }
  return { forecast, ...japanTime(startMs + minute * 60_000) }
}

// One 24-hour response per model for the current Yari window. Only successful
// responses are cached. Selecting a different model cancels an unfinished request.
export class ForecastLoader {
  private readonly provider = new OpenMeteoWeatherProvider()
  private readonly cache = new Map<ForecastModel, ForecastRegion>()
  private active?: AbortController

  cancel() {
    this.active?.abort()
    this.active = undefined
  }

  cached(model: ForecastModel, startMs: number) {
    const series = this.cache.get(model)
    if (
      series &&
      Date.parse(series.hours[0].validAt) === startMs &&
      Date.now() - series.fetchedAt < 15 * 60_000
    )
      return series
    return null
  }

  async fetch(
    model: ForecastModel,
    startMs: number,
    receive: (result: ForecastRegion | string) => void,
  ) {
    this.cache.delete(model)
    const controller = new AbortController()
    this.active = controller
    const timeout = setTimeout(() => controller.abort(), 15_000)
    let result: ForecastRegion | string
    try {
      const series = await this.provider.load(model, startMs, controller.signal)
      if (controller !== this.active) return
      this.cache.set(model, series)
      result = series
    } catch {
      if (controller !== this.active) return
      result = controller.signal.aborted
        ? '予報の取得がタイムアウトしました'
        : '予報を取得できませんでした'
    } finally {
      clearTimeout(timeout)
      if (controller === this.active) this.active = undefined
    }
    receive(result)
  }
}
