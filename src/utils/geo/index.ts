import data from './peaks.json'
import { Vector3 } from 'three/webgpu'

export interface Origin {
  lat: number
  lon: number
}

const radians = Math.PI / 180
const radius = 6378137
export const yari: Origin = { lat: 36 + 20 / 60 + 31 / 3600, lon: 137 + 38 / 60 + 51 / 3600 }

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

// 国土地理院「立体地図（日本の主な山岳）」緯度36°・経度137°に続く分秒。
// https://maps.gsi.go.jp/3d/mountain/mountain.html
const coordinates = data as [string, number, number, number, number, number][]

export const peaks = coordinates.map(([name, m, s, em, es, elevation]) => {
  const lat = 36 + m / 60 + s / 3600
  const lon = 137 + em / 60 + es / 3600
  const { x, z } = geoToWorld(lat, lon, elevation)
  return { name, lat, lon, elevation, x, z }
})
