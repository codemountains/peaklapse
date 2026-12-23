import catalog from './areas.json'
import { Vector3 } from 'three/webgpu'

export interface Origin {
  lat: number
  lon: number
}

export interface Mountain extends Origin {
  id: string
  name: string
  reading: string
  romaji: string
  aliases: string
  prefectures: string
  region: string
  representative: boolean
  elevation: number
}

export interface Peak extends Mountain {
  x: number
  z: number
}

export interface MountainArea {
  id: string
  name: string
  radiusKm: number
  assetPath: string
  featured: string[]
  peaks: Peak[]
}

const radians = Math.PI / 180
const radius = 6378137
const { lat, lon } = catalog[0].peaks[0]
export const yari: Origin = { lat, lon }

// Web Mercator is conformal. Anchor its scale to ground metres at the summit.
// Subtract the origin in double precision before building Float32 GPU attributes.
const mercator = (lat: number) => Math.asinh(Math.tan(lat * radians))
const scale = (origin: Origin) => radius * Math.cos(origin.lat * radians)

export function geoToWorld(lat: number, lon: number, elevation = 0, origin = yari) {
  const k = scale(origin)
  return new Vector3(
    (lon - origin.lon) * radians * k,
    elevation,
    (mercator(origin.lat) - mercator(lat)) * k,
  )
}

export function worldToGeo(x: number, y: number, z: number, origin = yari) {
  const k = scale(origin)
  return {
    lat: Math.atan(Math.sinh(mercator(origin.lat) - z / k)) / radians,
    lon: origin.lon + x / (radians * k),
    elevation: y,
  }
}

// North-west corner. Both the elevation grid and the photo use these XYZ bounds.
export function tileBounds(zoom: number, column: number, row: number, origin = yari) {
  const count = 2 ** zoom
  const size = (2 * Math.PI * scale(origin)) / count
  const x = (column - count * (0.5 + origin.lon / 360)) * size
  const z = (row - count * (0.5 - mercator(origin.lat) / (2 * Math.PI))) * size
  return { x, z, size }
}

// MountainSet JP の地点を山域別に抽出。各山域の先頭が地形と予報の共通原点。
export const areas: MountainArea[] = catalog.map((area) => ({
  ...area,
  peaks: area.peaks.map((peak) => {
    const { x, z } = geoToWorld(peak.lat, peak.lon, peak.elevation, area.peaks[0])
    return { ...peak, x, z }
  }),
}))
export const defaultArea = areas[0]
export const peaks = defaultArea.peaks
