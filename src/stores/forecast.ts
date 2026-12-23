import { estimateProfile, type CloudProfile, type ForecastLayer } from '../weather/cloudLayer'
import { sampleForecast, windOffsets } from '../weather/interpolate'
import {
  OpenMeteoWeatherProvider,
  FORECAST_HOURS,
  HOUR,
  type ForecastModel,
  type ForecastSeries,
} from '../weather/openMeteo'

export { HOUR }
export const LAST_HOUR = FORECAST_HOURS - 1
export const models = { jma_msm: 'JMA MSM', gfs: 'NOAA GFS', ecmwf_ifs: 'ECMWF IFS' } satisfies Record<
  ForecastModel,
  string
>
export const resolution = {
  jma_msm: '0.1° · 約11 km · 3時間',
  gfs: '0.25° · 約25 km · 1時間',
  ecmwf_ifs: '0.25° · 約25 km · 3時間',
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
  series: ForecastSeries | null
  sample: ForecastSeries['hours'][number] | null
  profile: CloudProfile | null
  layer: ForecastLayer | null
  error: string | null
}

export function forecastFrame(
  model: ForecastModel,
  startMs: number,
  index: number,
  series: ForecastSeries | null = null,
) {
  // Round once to the displayed minute so direct selection and playback agree.
  const minute = Math.round(index * 60)
  index = minute / 60
  const sample = series ? sampleForecast(series, index) : null
  const profile =
    series && sample ? estimateProfile(sample.levels, model, windOffsets(series, index)) : null
  const forecast: ForecastWindow = {
    model,
    startMs,
    index,
    series,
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
  private readonly cache = new Map<ForecastModel, ForecastSeries>()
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
    receive: (result: ForecastSeries | string) => void,
  ) {
    this.cache.delete(model)
    const controller = new AbortController()
    this.active = controller
    const timeout = setTimeout(() => controller.abort(), 15_000)
    let result: ForecastSeries | string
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
