import type { Peak } from '../utils/geo'
import { estimateProfile, type CloudProfile, type ForecastLayer } from '../weather/cloudLayer'
import { cellAt, weatherField, type ForecastCell, type WeatherField } from '../weather/spatial'
import {
  OpenMeteoWeatherProvider,
  ForecastRequestError,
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
export const modelIds = Object.keys(models) as ForecastModel[]
export const spacingKm = { jma_msm: 11, gfs: 25, ecmwf_ifs: 25 } satisfies Record<ForecastModel, number>
export const resolution = {
  jma_msm: `0.1° · 約${spacingKm.jma_msm} km · 3時間`,
  gfs: `0.25° · 約${spacingKm.gfs} km · 1〜3時間`,
  ecmwf_ifs: `0.25° · 約${spacingKm.ecmwf_ifs} km · 3〜6時間`,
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

// A series may end early or have a long tail of nulls. Match the renderer:
// one usable profile anywhere in the region suffices, including clear skies.
// Cache per response so scrubbing and comparison never rescan the tail.
const validEnds = new WeakMap<ForecastRegion, number>()
export function lastValidHour(series: ForecastRegion): number {
  const known = validEnds.get(series)
  if (known !== undefined) return known
  const end = series.hours.findLastIndex((_, index) =>
    series.cells.some((cell) =>
      estimateProfile(cell.hours[index].levels, series.model, series.origin.elevation),
    ),
  )
  validEnds.set(series, end)
  return end
}

export interface ForecastWindow {
  model: ForecastModel
  startMs: number
  index: number
  series: ForecastRegion | null
  outOfRange: boolean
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
  const outOfRange = series !== null && (index < 0 || index > lastValidHour(series))
  const cells = series && !outOfRange ? series.cells.map((cell) => cellAt(cell, index)) : []
  // HUD numbers always refer to the area's central grid point. A partial
  // outage there need not stop rendering the surrounding mountain range.
  const sample = cells[0]?.sample ?? null
  const profile = cells[0]?.profile ?? null
  const forecast: ForecastWindow = {
    model,
    startMs,
    index,
    series,
    outOfRange,
    cells,
    field: weatherField(cells),
    sample,
    profile,
    layer: profile?.representative ?? null,
    error: null,
  }
  return { forecast, ...japanTime(startMs + minute * 60_000) }
}

// Keep the other requests alive only while the comparison is open. Switching
// to an in-flight model then reuses the very same response for the scene.
export class ForecastLoader {
  private readonly provider = new OpenMeteoWeatherProvider()
  private readonly active = new Map<
    ForecastModel,
    { controller: AbortController; promise: Promise<void> }
  >()

  cancel(except?: ForecastModel) {
    for (const [model, { controller }] of this.active) {
      if (model === except) continue
      controller.abort()
      this.active.delete(model)
    }
  }

  fetch(
    model: ForecastModel,
    startMs: number,
    origin: Peak,
    force: boolean,
    receive: (result: ForecastRegion | string) => void,
  ) {
    const pending = this.active.get(model)
    if (pending && !force) return pending.promise
    pending?.controller.abort()
    const controller = new AbortController()
    const promise = this.load(model, startMs, origin, controller).then((result) => {
      if (controller !== this.active.get(model)?.controller) return
      this.active.delete(model)
      receive(result)
    })
    this.active.set(model, { controller, promise })
    return promise
  }

  private async load(model: ForecastModel, startMs: number, origin: Peak, controller: AbortController) {
    const timeout = setTimeout(() => controller.abort(), 15_000)
    try {
      return await this.provider.load(model, startMs, controller.signal, origin)
    } catch (error) {
      if (controller.signal.aborted) return '予報の取得がタイムアウトしました'
      return error instanceof ForecastRequestError ? error.message : '予報を取得できませんでした'
    } finally {
      clearTimeout(timeout)
    }
  }
}
