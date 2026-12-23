import { Box3, Frustum, Matrix4, Vector3, type PerspectiveCamera } from 'three/webgpu'
import { tileBounds, type Origin } from '../../utils/geo'

export interface TileMeta {
  x: number
  y: number
  z: number
  min: number
  max: number
  res: number
}

export interface Manifest extends Origin {
  version: number
  segments: number
  border: number
  gutter: number
  tiles: TileMeta[]
}

export const segments = 128
export type Quality = 'low' | 'medium' | 'high'

export class TileNode {
  readonly id: string
  readonly box: Box3
  readonly step: number
  readonly imageSize: number
  readonly bytes: number
  readonly children: TileNode[] = []
  readonly meta: TileMeta

  constructor(meta: TileMeta, manifest: Manifest) {
    this.meta = meta
    this.id = [meta.z, meta.x, meta.y].join('/')
    const { x, z, size } = tileBounds(meta.z, meta.x, meta.y, manifest)
    this.box = new Box3(new Vector3(x, meta.min, z), new Vector3(x + size, meta.max, z + size))
    this.step = size / segments
    this.imageSize = meta.res + 2 * manifest.gutter
    // position, normal, uv; surface and skirt indices; RGBA8 with mip chain
    this.bytes =
      ((segments + 1) ** 2 + (segments + 1) * 4) * 32 +
      (segments ** 2 + 4 * segments) * 12 +
      Math.ceil((this.imageSize ** 2 * 4 * 4) / 3)
  }

  contains(x: number, z: number) {
    return x >= this.box.min.x && z >= this.box.min.z && x <= this.box.max.x && z <= this.box.max.z
  }
}

export function createTree(manifest: Manifest) {
  if (
    manifest.version !== 1 ||
    manifest.segments !== segments ||
    manifest.border !== 1 ||
    !manifest.tiles.length
  )
    throw new Error('地形データの形式を確認してください')
  const nodes = new Map<string, TileNode>()
  const roots: TileNode[] = []
  for (const meta of manifest.tiles) {
    const node = new TileNode(meta, manifest)
    nodes.set(node.id, node)
  }
  for (const node of nodes.values()) {
    const { z, x, y } = node.meta
    const parent = nodes.get([z - 1, x >> 1, y >> 1].join('/'))
    if (parent) parent.children.push(node)
    else roots.push(node)
  }
  return roots
}

const budgets = {
  low: { pixels: 8.5, max: 72, mib: 112 },
  medium: { pixels: 5.4, max: 132, mib: 214 },
  high: { pixels: 3.8, max: 192, mib: 340 },
}

// Split the node with the largest projected grid spacing first. Parents and
// siblings remain resident together so downloads and evictions never leave holes.
export class TerrainLOD {
  readonly required = new Set<TileNode>()
  readonly splits = new Set<TileNode>()
  private readonly frustum = new Frustum()
  private readonly viewProjection = new Matrix4()
  private readonly candidates: { node: TileNode; score: number }[] = []
  private readonly roots: TileNode[]
  limit = 0

  constructor(roots: TileNode[]) {
    this.roots = roots
  }

  select(camera: PerspectiveCamera, height: number, quality: Quality) {
    const budget = budgets[quality]
    const { required, splits, candidates, frustum } = this
    required.clear()
    splits.clear()
    candidates.length = 0
    this.viewProjection.multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse)
    frustum.setFromProjectionMatrix(this.viewProjection, camera.coordinateSystem, camera.reversedDepth)
    const focal = height * 0.5 * camera.projectionMatrix.elements[5]
    const nearSummit = quality === 'high' && Math.hypot(camera.position.x, camera.position.z) < 6600
    let bytes = 0
    function visit(node: TileNode) {
      required.add(node)
      bytes += node.bytes
      if (node.children.length !== 4) return
      const distance = Math.max(1, node.box.distanceToPoint(camera.position))
      if (distance > 400 && !frustum.intersectsBox(node.box)) return
      // Preserve the distinctive summit silhouette even in the sea-of-clouds
      // panorama. The apex is only 18 m from an XYZ tile edge.
      const summit =
        nearSummit &&
        node.box.min.x < 180 &&
        node.box.max.x > -180 &&
        node.box.min.z < 180 &&
        node.box.max.z > -180
      const score = (focal * node.step) / distance + (summit ? 5000 : 0)
      if (score > budget.pixels) candidates.push({ node, score })
    }
    for (const node of this.roots) visit(node)
    this.limit = Math.max(budget.mib * 1024 ** 2, bytes)
    while (candidates.length && required.size + 4 <= budget.max) {
      candidates.sort((a, b) => a.score - b.score)
      const { node } = candidates.pop()!
      const cost = node.children.reduce((sum, item) => sum + item.bytes, 0)
      if (bytes + cost > this.limit) continue
      splits.add(node)
      for (const child of node.children) visit(child)
    }
  }
}
