import { DurableObject } from 'cloudflare:workers'
import areas from '../src/utils/geo/areas.json'
import {
  forecastQuery,
  HOUR,
  isForecastModel,
  parseRegion,
  requestedHours,
  type ForecastModel,
} from '../src/weather/forecastApi'

const hour = () => Math.floor(Date.now() / HOUR) * HOUR
const noStore = { 'Cache-Control': 'no-store' }

// Use tenths of a call throughout. Only cache misses compete for the shared allowance.
// At 8,000/day the monthly total also stays below 300,000 even in a 31-day month.
const limits = [
  { ms: 60_000, limit: 550 },
  { ms: HOUR, limit: 4_500 },
  { ms: 24 * HOUR, limit: 8_000 },
]

export class ForecastBudget extends DurableObject {
  reserve(tenths: number) {
    const now = Date.now()
    const kv = this.ctx.storage.kv
    const counters = limits.map(({ ms, limit }) => {
      const period = Math.floor(now / ms)
      const key = String(ms)
      const previous = kv.get<{ period: number; total: number }>(key)
      const total = (previous?.period === period ? previous.total : 0) + tenths
      return { key, period, total, limit }
    })
    // Synchronous SQLite operations execute without interleaving another request.
    if (counters.some(({ total, limit }) => total > limit * 10)) return false
    for (const { key, period, total } of counters) kv.put(key, { period, total })
    console.info({ event: 'usage', calls: tenths / 10, dayCalls: counters[2].total / 10 })
    return true
  }
}

type Entry = { start: number; fetchedAt: number; json: string }
type Result = Entry | 429 | 502 | 503

// Deploys and rollbacks can change the requested window within the same hour.
const cacheKey = (model: ForecastModel) => `forecast:${requestedHours(model)}`

export class ForecastCache extends DurableObject {
  private pending?: { start: number; result: Promise<Result> }

  async forecast(areaId: string, model: ForecastModel): Promise<Result> {
    const start = hour()
    const saved = this.ctx.storage.kv.get<Entry>(cacheKey(model))
    if (saved?.start === start) {
      console.info({ event: 'hit', areaId, model })
      return saved
    }
    if (this.pending?.start === start) return this.pending.result
    const result = this.refresh(start, areaId, model).catch(() => {
      // Keep exception strings (which may include upstream URLs) out of RPC and logs.
      console.error({ event: 'refresh-error', areaId, model })
      return 502 as const
    })
    this.pending = { start, result }
    try {
      return await result
    } finally {
      if (this.pending?.result === result) this.pending = undefined
    }
  }

  private async refresh(start: number, areaId: string, model: ForecastModel): Promise<Result> {
    const area = areas.find((area) => area.id === areaId)!
    const origin = { ...area.peaks[0], x: 0, z: 0 }
    const { params, requested, tenths } = forecastQuery(model, start, origin)
    const budget = this.ctx.exports.ForecastBudget.getByName('open-meteo')
    if (!(await budget.reserve(tenths))) return 429

    const key = this.env.OPEN_METEO_API_KEY
    const host = key ? 'customer-api.open-meteo.com' : 'api.open-meteo.com'
    if (key) params.set('apikey', key)
    const response = await fetch(`https://${host}/v1/forecast?${params}`, {
      signal: AbortSignal.timeout(12_000),
      redirect: 'error',
      cache: 'no-store',
    })
    if (!response.ok) {
      console.warn({ event: 'upstream-error', areaId, model, status: response.status })
      return response.status === 429 ? 429 : 502
    }
    const json = await response.text()
    const fetchedAt = Date.now()
    if (hour() !== start) {
      console.warn({ event: 'stale', areaId, model })
      return 503
    }
    // Reject invalid units, times and grid coordinates before sharing an upstream response.
    parseRegion(JSON.parse(json), start, model, requested, origin, fetchedAt)
    const entry = { start, fetchedAt, json }
    this.ctx.storage.kv.put(cacheKey(model), entry)
    console.info({ event: 'refresh', areaId, model, fetchedAt })
    return entry
  }
}

function empty(status: number) {
  return new Response(null, { status, headers: noStore })
}

export default {
  async fetch(request, _env, ctx) {
    const { pathname, searchParams } = new URL(request.url)
    if (pathname === '/api/events') {
      if (request.method !== 'POST') return empty(405)
      const event = request.headers.get('X-Peaklapse-Event')
      if (event !== 'render-error' && event !== 'gpu-fallback' && event !== 'stale') return empty(400)
      console.warn({ event })
      return empty(204)
    }
    if (pathname !== '/api/forecast') return empty(404)
    if (request.method !== 'GET') return empty(405)
    const area = searchParams.get('area')
    const model = searchParams.get('model')
    if (searchParams.size !== 2 || !area || !areas.some((a) => a.id === area) || !isForecastModel(model))
      return empty(400)
    try {
      const cache = ctx.exports.ForecastCache.getByName(`${area}:${model}`)
      const result = await cache.forecast(area, model)
      if (typeof result === 'number') {
        console.warn({ event: 'unavailable', area, model, status: result })
        return empty(result)
      }
      if (result.start !== hour()) {
        console.warn({ event: 'stale', area, model })
        return empty(503)
      }
      return new Response(result.json, {
        headers: {
          ...noStore,
          'Content-Type': 'application/json',
          'X-Forecast-Fetched-At': String(result.fetchedAt),
        },
      })
    } catch {
      console.error({ event: 'forecast-error', area, model })
      return empty(502)
    }
  },
} satisfies ExportedHandler<Cloudflare.Env>
