import { create } from 'zustand'
import type { MountainArea, Peak } from '../utils/geo'
import { preset, type WeatherId, type CloudSettings } from '../weather'
import type { ForecastModel, ForecastRegion } from '../weather/openMeteo'
import { restoreFromUrl, type Pose, type SelectedPoint } from './share'
import {
  currentHour,
  forecastFrame,
  ForecastLoader,
  HOUR,
  LAST_HOUR,
  lastValidHour,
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
  area: MountainArea
  selectMountain(area: MountainArea, peak: Peak): void
  /** JST date and minutes since local midnight. */
  date: string
  minutes: number
  playing: boolean
  sunrise: number | null
  sunset: number | null
  view: number
  cameraCommand: { id: number; action: 'view' | 'north' | 'peak' } | null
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
  // All sources are cleared together on an area or forecast-hour change.
  const series = useSimulation.getState().sources[model]
  return typeof series === 'object' ? series : null
}

// Preserve the selected instant as the window rolls across an hour boundary.
function currentWindow(forecast: ForecastWindow) {
  const startMs = currentHour()
  const index = Math.max(0, Math.min(LAST_HOUR, forecast.index + (forecast.startMs - startMs) / HOUR))
  return { startMs, index }
}

// All entries in sources share an area and UTC start hour. Only the active
// model may change the rendered field, even when requests finish out of order.
function requestModel(model: ForecastModel, force = false) {
  const { area, forecast, sources } = useSimulation.getState()
  if (!force && cached(model)) return
  if (sources[model] !== undefined) {
    useSimulation.setState({ sources: { ...sources, [model]: undefined } })
  }
  return loader.fetch(model, forecast.startMs, area.peaks[0], force, (result) => {
    // A request can finish just after the hour, before the UI timer fires.
    if (currentHour() !== forecast.startMs) {
      if (typeof document === 'undefined' || !document.hidden) {
        const state = useSimulation.getState()
        void state.loadForecast(state.forecast.model)
      }
      return
    }
    useSimulation.setState(({ forecast, sources }) => {
      const next = { sources: { ...sources, [model]: result } }
      if (forecast.model !== model) return next
      if (typeof result === 'string') return { ...next, forecast: { ...forecast, error: result } }
      return { ...next, ...forecastFrame(model, forecast.startMs, forecast.index, result) }
    })
  })
}

function requestComparisons(active: ForecastModel, force = false) {
  for (const model of modelIds) if (model !== active) void requestModel(model, force)
}

export const useSimulation = create<SimulationState>((set, get) => ({
  ...forecastFrame(restored.model, initialHour, restored.index),
  area: restored.area,
  selectMountain: (area, peak) => {
    const { area: previous, forecast, mock, cameraCommand } = get()
    const selection = {
      point: peak,
      view: INITIAL_VIEW,
      cameraCommand: { id: (cameraCommand?.id ?? 0) + 1, action: 'peak' as const },
      comparing: peak.id !== area.peaks[0].id,
      picking: false,
      playing: false,
      notice: '',
    }
    if (area.id === previous.id) {
      set(selection)
      if (currentHour() !== forecast.startMs) return void get().loadForecast(forecast.model)
      if (mock) void get().loadForecast(forecast.model)
      if (selection.comparing) requestComparisons(forecast.model)
      else loader.cancel(forecast.model)
      return
    }

    // Abort every model before replacing the projection. Subscribers must
    // never see a new area with the previous terrain's camera or weather.
    loader.cancel()
    const { startMs, index } = currentWindow(forecast)
    set({
      area,
      ...selection,
      ...forecastFrame(forecast.model, startMs, index),
      sources: {},
      mock: false,
      haze: 1,
      status: 'loading',
      message: '',
      sunrise: null,
      sunset: null,
      heading: 0,
      getCameraPose: () => null,
      stats: {},
    })
    void requestModel(forecast.model)
    if (selection.comparing) requestComparisons(forecast.model)
  },
  sources: {},
  point: restored.point,
  notice: restored.notice,
  getCameraPose: () => restored.pose,
  comparing: false,
  picking: false,
  setPoint: (point) => set({ point, picking: false, notice: '' }),
  setComparing: (comparing) => {
    set({ comparing, picking: false })
    const { forecast, loadForecast } = get()
    if (currentHour() !== forecast.startMs) return void loadForecast(forecast.model)
    if (!comparing) return loader.cancel(forecast.model)
    requestComparisons(forecast.model)
  },
  mock: false,
  playing: false,
  sunrise: null,
  sunset: null,
  view: restored.view,
  cameraCommand: restored.focusPeak ? { id: 1, action: 'peak' } : null,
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
    const { startMs, index } = currentWindow(forecast)
    const rolled = startMs !== forecast.startMs
    if (rolled) loader.cancel()
    else if (!comparing) loader.cancel(model)
    const series = force || rolled ? null : cached(model)
    set({
      ...forecastFrame(model, startMs, index, series),
      ...(rolled || (force && comparing) ? { sources: {} } : {}),
      mock: false,
      playing: false,
      haze: 1,
    })
    if (comparing && (rolled || force)) requestComparisons(model, force)
    if (!series) await requestModel(model, force)
  },
  selectHour: (value, play = false) => {
    const {
      mock,
      forecast: { model, startMs, series },
      loadForecast,
    } = get()
    if (mock || !series || !Number.isFinite(value)) return
    if (currentHour() !== startMs) return void loadForecast(model)
    const index = Math.max(0, Math.min(LAST_HOUR, value))
    const frame = forecastFrame(model, startMs, index, series)
    set({
      ...frame,
      playing: play && frame.forecast.index < lastValidHour(series) && frame.forecast.field !== null,
    })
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
