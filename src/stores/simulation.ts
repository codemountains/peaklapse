import { create } from 'zustand'
import { preset, type WeatherId, type CloudSettings } from '../weather'
import type { ForecastModel, ForecastRegion } from '../weather/openMeteo'
import { restoreFromUrl, type Pose, type SelectedPoint } from './share'
import {
  currentHour,
  forecastFrame,
  ForecastLoader,
  HOUR,
  LAST_HOUR,
  MAX_AGE_MS,
  modelIds,
  type ForecastWindow,
} from './forecast'

export type Quality = 'low' | 'medium' | 'high'
export type Visualization = 'normal' | 'depth' | 'density'
export const INITIAL_VIEW = 3 // 雲海の上

export interface Stats {
  backend: string
  fps: number
  frameMs: number
  cpuMs: number
  gpuMs: number | null
  calls: number
  triangles: number
  tiles: number
  textures: number
  memoryMB: number
  raySteps: number
  lightSteps: number
  cloudResolution: string
}

export interface SimulationState {
  /** JST date and minutes since local midnight. */
  date: string
  minutes: number
  playing: boolean
  sunrise: number | null
  sunset: number | null
  view: number
  cameraCommand: { id: number; action: 'view' | 'north' } | null
  heading: number
  forecast: ForecastWindow
  sources: Partial<Record<ForecastModel, ForecastRegion | string>>
  comparing: boolean
  picking: boolean
  point: SelectedPoint
  notice: string
  getCameraPose(): Pose | null
  setPoint(point: SelectedPoint): void
  setComparing(open: boolean): void
  mock: boolean
  weather: WeatherId
  clouds: CloudSettings
  haze: number
  quality: Quality
  terrainShadows: boolean
  cloudShadows: boolean
  labels: boolean
  status: 'loading' | 'ready' | 'error'
  message: string
  stats: Partial<Stats>
  debug: boolean
  wireframe: boolean
  visualization: Visualization
  setView(view: number): void
  pointNorth(): void
  loadForecast(model: ForecastModel, force?: boolean): Promise<void>
  selectHour(index: number, play?: boolean): void
  startMock(): void
  setWeather(id: WeatherId): void
  adjustClouds(patch: Partial<CloudSettings>): void
  setMinutes(minutes: number): void
  advance(minutes: number): void
}

const mobile =
  typeof window !== 'undefined' && window.matchMedia('(max-width: 767px), (pointer: coarse)').matches

const loader = new ForecastLoader()
const initialHour = currentHour()
const restored = restoreFromUrl(
  typeof window === 'undefined' ? 'http://localhost/' : window.location.href,
  initialHour,
)

export function stopForecast() {
  loader.cancel()
}

function cached(model: ForecastModel) {
  const series = useSimulation.getState().sources[model]
  return series && typeof series !== 'string' && Date.now() - series.fetchedAt < MAX_AGE_MS
    ? series
    : null
}

// All entries in sources belong to the same 24-hour window. Only the active
// model may change the rendered field, even when requests finish out of order.
function requestModel(model: ForecastModel, force = false) {
  const { forecast, sources } = useSimulation.getState()
  if (!force && cached(model)) return
  useSimulation.setState({ sources: { ...sources, [model]: undefined } })
  return loader.fetch(model, forecast.startMs, force, (result) => {
    useSimulation.setState(({ forecast, sources }) => {
      const next = { sources: { ...sources, [model]: result } }
      if (forecast.model !== model) return next
      if (typeof result === 'string') return { ...next, forecast: { ...forecast, error: result } }
      return { ...next, ...forecastFrame(model, forecast.startMs, forecast.index, result) }
    })
  })
}

export const useSimulation = create<SimulationState>((set, get) => ({
  ...forecastFrame(restored.model, initialHour, restored.index),
  sources: {},
  point: restored.point,
  notice: restored.notice,
  getCameraPose: () => restored.pose,
  comparing: false,
  picking: false,
  setPoint: (point) => set({ point, picking: false, notice: '' }),
  setComparing: (comparing) => {
    set({ comparing, picking: false })
    const { forecast } = get()
    if (!comparing) return loader.cancel(forecast.model)
    for (const model of modelIds) {
      if (model !== forecast.model) void requestModel(model)
    }
  },
  mock: false,
  playing: false,
  sunrise: null,
  sunset: null,
  view: restored.view,
  cameraCommand: null,
  heading: 0,
  weather: 'sea',
  clouds: preset('sea'),
  haze: 1,
  quality: mobile ? 'medium' : 'high',
  terrainShadows: true,
  cloudShadows: true,
  labels: false,
  status: 'loading',
  message: '',
  stats: {},
  debug: false,
  wireframe: false,
  visualization: 'normal',

  // A repeated selection after manually orbiting must fly to the preset again.
  setView: (view) =>
    set(({ cameraCommand }) => ({
      view,
      cameraCommand: { id: (cameraCommand?.id ?? 0) + 1, action: 'view' },
    })),
  pointNorth: () =>
    set(({ cameraCommand }) => ({
      cameraCommand: { id: (cameraCommand?.id ?? 0) + 1, action: 'north' },
    })),
  loadForecast: async (model, force = false) => {
    const { forecast, comparing } = get()
    const startMs = currentHour()
    const rolled = startMs !== forecast.startMs
    if (rolled) loader.cancel()
    else if (!comparing) loader.cancel(model)
    // Preserve the selected instant as the window rolls across an hour boundary.
    const index = Math.max(0, Math.min(LAST_HOUR, forecast.index + (forecast.startMs - startMs) / HOUR))
    const series = force || rolled ? null : cached(model)
    set({
      ...forecastFrame(model, startMs, index, series),
      ...(rolled || (force && comparing) ? { sources: {} } : {}),
      mock: false,
      playing: false,
      haze: 1,
    })
    if (comparing && (rolled || force)) {
      for (const other of modelIds) if (other !== model) void requestModel(other, force)
    }
    if (!series) await requestModel(model, force)
  },
  selectHour: (value, play = false) => {
    const {
      mock,
      forecast: { model, startMs, series },
    } = get()
    if (mock || !series || !Number.isFinite(value)) return
    const index = Math.max(0, Math.min(LAST_HOUR, value))
    const frame = forecastFrame(model, startMs, index, series)
    set({ ...frame, playing: play && frame.forecast.index < LAST_HOUR && frame.forecast.field !== null })
  },
  startMock: () => {
    loader.cancel()
    set({
      mock: true,
      picking: false,
      comparing: false,
      notice: '',
      playing: false,
      date: '2026-10-10',
      minutes: 372,
      weather: 'sea',
      clouds: preset('sea'),
      haze: 1,
    })
  },
  setWeather: (weather) => set({ weather, clouds: preset(weather) }),
  adjustClouds: (patch) =>
    set(({ clouds }) => {
      const next = { ...clouds, ...patch }
      // Keep a non-empty layer while dragging either altitude past the other.
      if (patch.base !== undefined) next.top = Math.max(next.top, next.base + 100)
      if (patch.top !== undefined) next.base = Math.min(next.base, next.top - 100)
      return { clouds: next }
    }),
  setMinutes: (value) =>
    set({
      minutes: Math.max(0, Math.min(1439, Math.round(value))),
      playing: false,
    }),
  advance: (elapsed) =>
    set(({ date, minutes }) => {
      const next = minutes + elapsed
      if (next < 1440) return { minutes: next }
      // Translate calendar days only. Avoid the browser's local time zone and DST.
      const midnight = Date.parse(date + 'T00:00:00Z')
      const following = new Date(midnight + Math.floor(next / 1440) * 86_400_000)
      return { date: following.toISOString().slice(0, 10), minutes: next % 1440 }
    }),
}))
