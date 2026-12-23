import {
  Data3DTexture,
  DataTexture,
  LinearFilter,
  NearestFilter,
  RedFormat,
  RepeatWrapping,
} from 'three/webgpu'

async function read(name: string, length: number, signal: AbortSignal) {
  const root = import.meta.env.VITE_ASSET_BASE ?? import.meta.env.BASE_URL + 'assets'
  const response = await fetch(root + '/noise/' + name + '.bin', { signal })
  const data = new Uint8Array(await response.arrayBuffer())
  if (!response.ok || data.length !== length)
    throw new Error('雲データを確認してください（pnpm data:prepare）')
  return data
}

function volume(data: Uint8Array<ArrayBuffer>, size: number) {
  const texture = new Data3DTexture(data, size, size, size)
  texture.wrapR = RepeatWrapping
  return texture
}

export async function loadNoise(signal: AbortSignal) {
  const [base, detail, weather, blue] = await Promise.all([
    read('base', 128 ** 3, signal),
    read('detail', 48 ** 3, signal),
    read('weather', 512 ** 2, signal),
    read('blue', 128 ** 2, signal),
  ])
  signal.throwIfAborted()
  const maps = {
    base: volume(base, 128),
    detail: volume(detail, 48),
    weather: new DataTexture(weather, 512, 512, RedFormat),
    blue: new DataTexture(blue, 128, 128, RedFormat),
  }
  for (const map of Object.values(maps)) {
    map.format = RedFormat
    map.wrapS = map.wrapT = RepeatWrapping
    map.minFilter = map.magFilter = map === maps.blue ? NearestFilter : LinearFilter
    map.needsUpdate = true
  }
  return maps
}
export type CloudNoise = Awaited<ReturnType<typeof loadNoise>>
