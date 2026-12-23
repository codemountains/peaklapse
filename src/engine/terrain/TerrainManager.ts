import {
  Matrix4,
  type Data3DTexture,
  type MeshStandardNodeMaterial,
  type PerspectiveCamera,
  type Scene,
} from 'three/webgpu'
import { createTree, TerrainLOD, type Manifest, type Quality, type TileNode } from './TerrainLOD'
import { TerrainTile } from './TerrainTile'
import { terrainMaterial } from './TerrainMaterial'
import { TileCache } from './TileCache'
import { defaultArea, type MountainArea } from '../../utils/geo'

async function request(path: string, signal: AbortSignal) {
  const base = import.meta.env.VITE_ASSET_BASE ?? import.meta.env.BASE_URL + 'assets'
  const response = await fetch(base + '/' + path, { signal })
  if (!response.ok) throw new Error('地形データを取得できません ' + path + ' HTTP ' + response.status)
  return response
}

export class TerrainManager {
  private readonly scene: Scene
  private readonly base: MeshStandardNodeMaterial
  private readonly anisotropy: number
  private readonly area: MountainArea
  private readonly lifetime = new AbortController()
  private readonly cache = new TileCache()
  private readonly active = new Set<TerrainTile>()
  private readonly loading = new Map<TileNode, AbortController>()
  private readonly retries = new Map<TileNode, number>()
  private lastHit?: TerrainTile
  private readonly view = new Matrix4()
  private readonly lastView = new Matrix4()
  private roots: TileNode[] = []
  private lod = new TerrainLOD([])
  private height = 0
  private quality?: Quality
  private lastSelect = -Infinity
  private pending = 0

  constructor(
    scene: Scene,
    customize?: (material: MeshStandardNodeMaterial) => void,
    anisotropy = 4,
    detail?: Data3DTexture,
    area = defaultArea,
  ) {
    this.area = area
    this.scene = scene
    this.anisotropy = Math.max(1, anisotropy)
    this.base = terrainMaterial(detail)
    customize?.(this.base)
  }

  async init() {
    const { signal } = this.lifetime
    const response = await request(this.area.assetPath + 'terrain/manifest.json', signal)
    const manifest: Manifest = await response.json()
    signal.throwIfAborted()
    const summit = this.area.peaks[0]
    if (manifest.lat !== summit.lat || manifest.lon !== summit.lon)
      throw new Error(this.area.name + 'の地形データと原点が一致しません')
    this.roots = createTree(manifest)
    if (!this.roots.some((node) => node.contains(0, 0)))
      throw new Error(this.area.name + 'の中心の地形データがありません')
    this.lod = new TerrainLOD(this.roots)
    let next = 0
    const loadRoots = async () => {
      while (next < this.roots.length) await this.load(this.roots[next++], signal)
    }
    await Promise.all(Array.from({ length: 4 }, loadRoots))
    for (const tile of this.cache.entries.values()) {
      tile.mesh.visible = true
      this.active.add(tile)
    }
  }

  private async load(node: TileNode, signal: AbortSignal) {
    const path = this.area.assetPath
    const [dem, blob] = await Promise.all([
      request(path + 'terrain/' + node.id + '.bin', signal).then((r) => r.arrayBuffer()),
      request(path + 'imagery/' + node.id + '.jpg', signal).then((r) => r.blob()),
    ])
    signal.throwIfAborted()
    const bitmap = await createImageBitmap(blob)
    try {
      signal.throwIfAborted()
      if (bitmap.width !== node.imageSize || bitmap.height !== node.imageSize)
        throw Error('航空写真サイズが不正です ' + node.id)
      const tile = new TerrainTile(node, new Float32Array(dem), bitmap, this.base, this.anisotropy)
      this.scene.add(tile.mesh)
      this.cache.set(node, tile)
    } catch (error) {
      bitmap.close()
      throw error
    }
  }

  private stream(now: number) {
    const { required } = this.lod
    for (const [node, controller] of this.loading) {
      if (!required.has(node)) controller.abort()
    }
    this.pending = 0
    for (const node of required) {
      if (this.cache.entries.has(node) || now < (this.retries.get(node) ?? 0)) continue
      this.pending++
      if (this.loading.size >= 4 || this.loading.has(node)) continue
      const controller = new AbortController()
      this.loading.set(node, controller)
      this.load(node, controller.signal)
        .catch((error) => {
          if (!controller.signal.aborted) {
            console.warn('地形取得失敗、親タイルを維持', node.id, error)
            this.retries.set(node, performance.now() + 15000)
          }
        })
        .finally(() => this.loading.delete(node))
    }
    if (this.cache.bytes > this.lod.limit) this.cache.retain(required, this.lod.limit)
  }

  private draw(node: TileNode, now: number, wireframe: boolean, parent?: TerrainTile) {
    const entries = this.cache.entries
    const tile = entries.get(node)!
    const wasVisible = tile.mesh.visible
    if (!wasVisible && parent) tile.startMorph(parent, now)
    const animating = tile.animate(now)
    if (animating) this.pending++
    if (!animating && this.lod.splits.has(node) && node.children.every((item) => entries.has(item))) {
      for (const child of node.children) this.draw(child, now, wireframe, wasVisible ? tile : undefined)
    } else {
      tile.mesh.visible = true
      const material = tile.mesh.material
      if (material.wireframe !== wireframe) {
        material.wireframe = wireframe
        material.needsUpdate = true
      }
      this.active.add(tile)
    }
  }

  update(camera: PerspectiveCamera, screenHeightPx: number, quality: Quality, wireframe = false) {
    if (this.lifetime.signal.aborted) return
    const now = performance.now()
    camera.updateMatrixWorld()
    this.view.multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse)
    if (
      this.quality !== quality ||
      this.height !== screenHeightPx ||
      (now - this.lastSelect > 75 && !this.view.equals(this.lastView))
    ) {
      this.lastView.copy(this.view)
      this.lastSelect = now
      this.quality = quality
      this.height = screenHeightPx
      this.lod.select(camera, screenHeightPx, quality)
      this.cache.retain(this.lod.required, this.lod.limit)
    }
    this.stream(now)
    this.active.clear()
    for (const root of this.roots) this.draw(root, now, wireframe)
    for (const tile of this.cache.entries.values()) {
      if (tile.mesh.visible && !this.active.has(tile)) {
        tile.mesh.visible = false
        tile.animate(Infinity)
      }
    }
  }

  heightAt(x: number, z: number) {
    // Consecutive samples in a pointer ray or label occlusion test usually lie
    // on one tile. Never use a cached tile after its LOD has been replaced.
    const hit = this.lastHit
    if (hit && this.active.has(hit) && hit.node.contains(x, z)) return hit.heightAt(x, z)
    for (const tile of this.active) {
      if (tile.node.contains(x, z)) {
        this.lastHit = tile
        return tile.heightAt(x, z)
      }
    }
    return 0
  }

  get stats() {
    return {
      tiles: this.cache.entries.size,
      visible: this.active.size,
      pending: this.pending,
      bytes: this.cache.bytes,
    }
  }

  dispose() {
    this.lifetime.abort()
    for (const controller of this.loading.values()) controller.abort()
    this.loading.clear()
    this.active.clear()
    this.lastHit = undefined
    this.retries.clear()
    this.cache.dispose()
    this.base.dispose()
    this.pending = 0
  }
}
