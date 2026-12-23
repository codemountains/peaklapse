import { create } from 'zustand'
import { preset, type WeatherId, type CloudSettings } from '../weather'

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
  setWeather(id: WeatherId): void
  adjustClouds(patch: Partial<CloudSettings>): void
  setMinutes(minutes: number): void
  advance(minutes: number): void
}

const mobile =
  typeof window !== 'undefined' && window.matchMedia('(max-width: 767px), (pointer: coarse)').matches

export const useSimulation = create<SimulationState>((set) => ({
  date: '2026-10-10',
  minutes: 372,
  playing: false,
  sunrise: null,
  sunset: null,
  view: INITIAL_VIEW,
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
