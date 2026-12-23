import { areas, defaultArea } from '../utils/geo'
import { forecastQuery, HOUR, parseRegion, type ForecastModel, type ForecastRegion } from './forecastApi'

export * from './forecastApi'

export class ForecastRequestError extends Error {}

export class OpenMeteoWeatherProvider {
  constructor(private readonly staging = import.meta.env.MODE === 'staging') {}

  async load(
    model: ForecastModel,
    startMs: number,
    signal: AbortSignal,
    origin = defaultArea.peaks[0],
  ): Promise<ForecastRegion> {
    const { params, requested } = forecastQuery(model, startMs, origin)
    const area = areas.find((area) => area.peaks[0].id === origin.id)
    if (this.staging && !area) throw new ForecastRequestError('未対応の山域です')
    const url = this.staging
      ? `/api/forecast?area=${area!.id}&model=${model}`
      : `https://api.open-meteo.com/v1/forecast?${params}`
    const response = await fetch(url, { signal, cache: 'no-store', redirect: 'manual' })
    if (this.staging && (response.type === 'opaqueredirect' || [401, 403].includes(response.status))) {
      throw new ForecastRequestError('認証を確認するため、ページを再読み込みしてください')
    }
    if (response.status === 429)
      throw new ForecastRequestError(
        '予報の利用上限に達しました（HTTP 429）。時間をおいて再確認してください',
      )
    if (!response.ok) throw new Error(`Open-Meteo から予報を取得できません（HTTP ${response.status}）`)
    const raw: unknown = await response.json()
    signal.throwIfAborted()
    const fetchedAt = this.staging ? Number(response.headers.get('X-Forecast-Fetched-At')) : Date.now()
    if (
      this.staging &&
      (!Number.isSafeInteger(fetchedAt) ||
        fetchedAt < startMs ||
        fetchedAt >= startMs + HOUR ||
        Date.now() >= startMs + HOUR)
    ) {
      reportEvent('stale')
      throw new ForecastRequestError('予報の対象期間が変わりました。再確認してください')
    }
    return parseRegion(raw, startMs, model, requested, origin, fetchedAt)
  }
}

// Do not transmit exception text, page URLs or camera/point data.
export function reportEvent(event: 'stale' | 'render-error' | 'gpu-fallback') {
  if (import.meta.env.MODE !== 'staging') return
  void fetch('/api/events', {
    method: 'POST',
    headers: { 'X-Peaklapse-Event': event },
    redirect: 'error',
    keepalive: true,
  }).catch(() => {})
}
