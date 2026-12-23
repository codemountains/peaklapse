import { readFileSync } from 'node:fs'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { Mesh, MeshStandardNodeMaterial, PerspectiveCamera, Scene, Vector3 } from 'three/webgpu'
import { areas, defaultArea, geoToWorld, tileBounds, worldToGeo, yari } from '../src/utils/geo'
import { createTree, TerrainLOD, type Manifest, TileNode } from '../src/engine/terrain/TerrainLOD'
import { buildGeometry, sampleSurface } from '../src/engine/terrain/TerrainTile'
import { TerrainManager } from '../src/engine/terrain/TerrainManager'
import { cameraPreset } from '../src/engine/camera/CameraPresets'

const root = { x: 14456, y: 6414, z: 14, min: 2000, max: 3200, res: 256 }
const manifest: Manifest = {
  ...yari,
  version: 1,
  segments: 128,
  border: 1,
  gutter: 8,
  tiles: [
    root,
    ...[0, 1, 2, 3].map((i) => ({
      ...root,
      x: root.x * 2 + (i % 2),
      y: root.y * 2 + Math.floor(i / 2),
      z: 15,
    })),
  ],
}

function panorama(area = defaultArea) {
  const camera = new PerspectiveCamera(46, 1.5, 0.7, 90000)
  const pose = cameraPreset('sea', false, area)
  camera.position.copy(pose.eye)
  camera.rotation.set(pose.pitch, -pose.yaw, 0, 'YXZ')
  camera.updateMatrixWorld()
  return camera
}

describe('山岳座標', () => {
  it('槍ヶ岳を原点として東・上・北をそれぞれ +X +Y -Z に写す', () => {
    expect(geoToWorld(yari.lat, yari.lon, 3180)).toEqual(new Vector3(0, 3180, 0))
    const northeast = geoToWorld(yari.lat + 0.01, yari.lon + 0.01)
    expect(northeast.x).toBeCloseTo(897, -1)
    expect(northeast.z).toBeCloseTo(-1113, -1)
  })

  it.each(areas)('$name の主峰を原点として全地点を地理座標に戻せる', (area) => {
    const origin = area.peaks[0]
    expect([origin.x, origin.z]).toEqual([0, 0])
    for (const p of area.peaks) {
      expect(Math.hypot(p.x, p.z)).toBeLessThanOrEqual(area.radiusKm * 1000)
      const geo = worldToGeo(p.x, p.elevation, p.z, origin)
      expect(geo.lat).toBeCloseTo(p.lat, 10)
      expect(geo.lon).toBeCloseTo(p.lon, 10)
      expect(geo.elevation).toBe(p.elevation)
    }
  })

  it('XYZ と地理座標が別の原点でも一致する', () => {
    const origin = { lat: 35.5, lon: 137 }
    const tile = tileBounds(15, 28912, 12828, origin)
    const corner = worldToGeo(tile.x, 0, tile.z, origin)
    expect(corner.lon).toBeCloseTo((28912 / 32768) * 360 - 180, 10)
    expect(corner.lat).toBeCloseTo(
      (Math.atan(Math.sinh(Math.PI * (1 - 25656 / 32768))) * 180) / Math.PI,
      10,
    )
  })
})

describe('地形ジオメトリとLOD', () => {
  it('傾斜法線と共有稜線の標高、画像余白のUVを一致させる', () => {
    const [west, east] = createTree(manifest)[0].children
    const grid = (offset: number) =>
      Float32Array.from({ length: 131 * 131 }, (_, i) => 2500 + offset + (i % 131) * 2)
    const a = buildGeometry(west, grid(0))
    const b = buildGeometry(east, grid(256))
    const i = 129 * 12 + 128,
      j = 129 * 12
    expect(a.geometry.attributes.position.getX(i)).toBe(b.geometry.attributes.position.getX(j))
    expect(a.geometry.attributes.position.getY(i)).toBe(b.geometry.attributes.position.getY(j))
    expect(a.geometry.attributes.normal.getX(i)).toBe(b.geometry.attributes.normal.getX(j))
    expect(a.geometry.attributes.normal.getX(i)).toBeLessThan(0)
    expect(a.geometry.attributes.uv.getX(i)).toBeCloseTo(264 / 272)
    expect(a.geometry.attributes.uv.getY(0)).toBeCloseTo(8 / 272)
    a.geometry.dispose()
    b.geometry.dispose()
  })

  it('衝突判定を三角形の対角線の両側で正しく補間する', () => {
    const pos = new Float32Array(131 * 3)
    pos[1] = 100
    pos[4] = 200
    pos[3 * 129 + 1] = 300
    pos[3 * 130 + 1] = 800
    expect(sampleSurface(pos, 0.25, 0.25)).toBe(175)
    expect(sampleSurface(pos, 0.75, 0.75)).toBe(525)
  })

  it('遠方の画質切替で親から4子へ一括で切り替える', () => {
    const lod = new TerrainLOD(createTree(manifest))
    lod.select(panorama(), 240, 'low')
    expect(lod.required.size).toBe(1)
    lod.select(panorama(), 240, 'high')
    expect(lod.required.size).toBe(5)
  })

  it('不足した子で親を置き換えない', () => {
    const lod = new TerrainLOD(createTree({ ...manifest, tiles: manifest.tiles.slice(0, -1) }))
    lod.select(panorama(), 2160, 'high')
    expect(lod.splits.size).toBe(0)
  })
})

describe('読込と破棄', () => {
  afterEach(() => {
    vi.restoreAllMocks()
    vi.unstubAllGlobals()
  })
  it.each(['lat', 'lon'] as const)(
    '山域の原点と %s が違う地形はタイル取得前に拒否する',
    async (axis) => {
      const area = areas.find((item) => item.id === 'fuji')!
      const { lat, lon } = area.peaks[0]
      const wrong = { ...manifest, lat, lon, [axis]: yari[axis] }
      const request = vi.fn(async () => Response.json(wrong))
      vi.stubGlobal('fetch', request)
      const terrain = new TerrainManager(new Scene(), undefined, 4, undefined, area)
      await expect(terrain.init()).rejects.toThrow('原点が一致しません')
      expect(request).toHaveBeenCalledWith(
        expect.stringContaining(area.assetPath + 'terrain/manifest.json'),
        expect.anything(),
      )
      expect(request).toHaveBeenCalledTimes(1)
      expect(terrain.stats.tiles).toBe(0)
      terrain.dispose()
    },
  )

  it('原点が正しくても、その周囲を含まないタイルは拒否する', async () => {
    const wrong = { ...manifest, tiles: [{ ...root, x: root.x + 1 }] }
    vi.stubGlobal('fetch', async () => Response.json(wrong))
    const terrain = new TerrainManager(new Scene())
    await expect(terrain.init()).rejects.toThrow('中心の地形データがありません')
    expect(terrain.stats.tiles).toBe(0)
    terrain.dispose()
  })

  it('親の読込中に破棄された場合はデコードし終えた画像も解放する', async () => {
    const close = vi.fn()
    const scene = new Scene()
    const terrain = new TerrainManager(scene)
    vi.stubGlobal('fetch', async (url: string) =>
      url.endsWith('.json') ? Response.json(manifest) : new Response(''),
    )
    vi.stubGlobal('createImageBitmap', async () => {
      terrain.dispose()
      return { width: 272, height: 272, close }
    })
    await expect(terrain.init()).rejects.toMatchObject({ name: 'AbortError' })
    expect(close).toHaveBeenCalledTimes(1)
    expect(scene.children).toHaveLength(0)
    expect(terrain.stats.tiles).toBe(0)
  })

  it('画角変更で不要になった子タイルの通信を中断し、親を維持する', async () => {
    const cancelled = vi.fn()
    vi.stubGlobal('createImageBitmap', async () => ({ width: 272, height: 272, close: vi.fn() }))
    vi.stubGlobal('fetch', async (url: string, { signal }: { signal: AbortSignal }) => {
      if (url.endsWith('.json')) return Response.json(manifest)
      if (url.includes('/15/'))
        return new Promise<Response>((_, reject) => {
          signal.addEventListener(
            'abort',
            () => {
              cancelled()
              reject(signal.reason)
            },
            { once: true },
          )
        })
      if (url.endsWith('.jpg')) return new Response('')
      return new Response(new Float32Array(131 ** 2).fill(3100).buffer)
    })
    const terrain = new TerrainManager(new Scene())
    await terrain.init()
    const camera = panorama()
    terrain.update(camera, 800, 'high')
    expect(terrain.stats.pending).toBe(4)
    camera.lookAt(7000, 3000, -6000)
    terrain.update(camera, 700, 'high')
    expect(cancelled).toHaveBeenCalledTimes(8)
    expect(terrain.stats.pending).toBe(0)
    expect(terrain.heightAt(0, 0)).toBe(3100)
    terrain.dispose()
  })

  it('実際の描画メッシュと標高補間を同期し、破棄時にGPUリソースと画像を解放する', async () => {
    const close = vi.fn()
    vi.stubGlobal('createImageBitmap', async () => ({ width: 272, height: 272, close }))
    vi.stubGlobal('fetch', async (url: string) => {
      if (url.endsWith('.json')) return Response.json(manifest)
      if (url.endsWith('.jpg')) return new Response('')
      const elevation = url.includes('/14/') ? 3100 : 3150
      return new Response(new Float32Array(131 ** 2).fill(elevation).buffer)
    })
    let now = 1000
    vi.spyOn(performance, 'now').mockImplementation(() => now)
    const scene = new Scene()
    const terrain = new TerrainManager(scene)
    await terrain.init()
    const camera = panorama()
    terrain.update(camera, 600, 'high')
    expect(terrain.heightAt(0, 0)).toBe(3100)
    await new Promise((resolve) => setTimeout(resolve))
    terrain.update(camera, 600, 'high')
    expect(terrain.stats.visible).toBe(4)
    now += 90
    terrain.update(camera, 600, 'high')
    expect(terrain.heightAt(0, 0)).toBeCloseTo(3125)
    now += 90
    terrain.update(camera, 600, 'high')
    expect(terrain.heightAt(0, 0)).toBe(3150)
    expect(terrain.stats.pending).toBe(0)
    const disposed = vi.fn()
    for (const mesh of scene.children) {
      if (mesh instanceof Mesh && mesh.material instanceof MeshStandardNodeMaterial) {
        mesh.geometry.addEventListener('dispose', disposed)
        mesh.material.addEventListener('dispose', disposed)
        mesh.material.map!.addEventListener('dispose', disposed)
      }
    }
    terrain.dispose()
    expect(scene.children).toHaveLength(0)
    expect(terrain.stats.bytes).toBe(0)
    expect(disposed).toHaveBeenCalledTimes(15)
    expect(close).toHaveBeenCalledTimes(5)
  })
})

it.each(areas)('$name の生成済み地形の山頂標高と広域視点の最大LODを検証する', (area) => {
  const path = 'public/assets/' + area.assetPath + 'terrain'
  const data = JSON.parse(readFileSync(path + '/manifest.json', 'utf8')) as Manifest
  const { lat, lon, elevation } = area.peaks[0]
  expect(data).toMatchObject({ lat, lon, radiusKm: area.radiusKm })
  const lod = new TerrainLOD(createTree(data))
  lod.select(panorama(area), 800, 'high')
  const highest = Math.max(...data.tiles.map((t) => t.z))
  expect(highest).toBeGreaterThanOrEqual(15)
  const summit = cameraPreset('summit', false, area).eye
  const tile = Array.from(lod.required).find(
    (n) => n.meta.z === highest && n.contains(summit.x, summit.z),
  )!
  expect(tile).toBeInstanceOf(TileNode)
  const buffer = readFileSync(path + '/' + tile.id + '.bin')
  const grid = new Float32Array(buffer.buffer, buffer.byteOffset, buffer.byteLength / 4)
  const { positions, geometry } = buildGeometry(tile, grid)
  const height = sampleSurface(
    positions,
    (summit.x - tile.box.min.x) / tile.step,
    (summit.z - tile.box.min.z) / tile.step,
  )
  expect(Math.abs(height - elevation)).toBeLessThanOrEqual(6)
  expect(lod.required.size).toBeLessThanOrEqual(192)
  expect(Array.from(lod.required).reduce((total, item) => total + item.bytes, 0)).toBeLessThanOrEqual(
    lod.limit,
  )
  geometry.dispose()
})
