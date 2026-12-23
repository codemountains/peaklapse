import { BufferAttribute, BufferGeometry, Mesh, type MeshStandardNodeMaterial } from 'three/webgpu'
import { segments as n, type TileNode } from './TerrainLOD'
import { terrainTexture } from './TerrainMaterial'

const width = n + 1
const stride = width + 2 // one DEM sample beyond each edge for central differences
const count = width ** 2
const skirt = new Uint16Array(4 * width)
const indices = new Uint16Array(6 * (n * n + 4 * n))
let cursor = 0
for (let y = 0; y < n; y++) {
  for (let x = 0; x < n; x++) {
    const a = y * width + x
    indices.set([a, a + width, a + 1, a + 1, a + width, a + width + 1], cursor)
    cursor += 6
  }
}
for (let i = 0; i < width; i++) {
  skirt[i] = i
  skirt[width + i] = n + i * width
  skirt[2 * width + i] = count - 1 - i
  skirt[3 * width + i] = (n - i) * width
}
for (let i = 0; i < skirt.length; i++) {
  if (i % width === n) continue
  indices.set([skirt[i], skirt[i + 1], count + i, count + i, skirt[i + 1], count + i + 1], cursor)
  cursor += 6
}

function copySkirts(positions: Float32Array, drop: number) {
  for (let i = 0; i < skirt.length; i++)
    positions[3 * (i + count) + 1] = positions[3 * skirt[i] + 1] - drop
}

// Sample the actual triangle, not a bilinear patch. On steep ridges the difference
// can exceed the camera's eye height.
export function sampleSurface(positions: Float32Array, u: number, v: number) {
  const col = Math.max(0, Math.min(n - 1, Math.floor(u)))
  const row = Math.max(0, Math.min(n - 1, Math.floor(v)))
  const i = (row * width + col) * 3 + 1
  const du = u - col,
    dv = v - row
  const b = positions[i + 3],
    c = positions[i + 3 * width]
  if (du + dv <= 1) return (1 - du - dv) * positions[i] + du * b + dv * c
  return (du + dv - 1) * positions[i + 3 * width + 3] + (1 - dv) * b + (1 - du) * c
}

export function buildGeometry(node: TileNode, data: Float32Array) {
  if (data.length !== stride ** 2) throw Error('DEM サイズが不正です ' + node.id)
  const geometry = new BufferGeometry()
  const { step, box, imageSize, meta } = node
  const gutter = 0.5 * (imageSize - meta.res)
  const positions = new Float32Array(3 * (count + skirt.length))
  const normals = new Float32Array(positions.length)
  const uv = new Float32Array(2 * (count + skirt.length))
  for (let row = 0; row < width; row++) {
    for (let column = 0; column < width; column++) {
      const k = (row + 1) * stride + column + 1
      const index = row * width + column
      const p = index * 3
      positions[p] = box.min.x + column * step
      positions[p + 1] = data[k]
      positions[p + 2] = box.min.z + row * step
      const dx = data[k - 1] - data[k + 1]
      const dz = data[k - stride] - data[k + stride]
      const len = Math.sqrt(dx * dx + dz * dz + 4 * step * step)
      normals[p] = dx / len
      normals[p + 1] = (2 * step) / len
      normals[p + 2] = dz / len
      uv[2 * index] = (gutter + (column / n) * meta.res) / imageSize
      uv[2 * index + 1] = (gutter + (row / n) * meta.res) / imageSize
    }
  }
  for (let i = 0; i < skirt.length; i++) {
    const src = skirt[i]
    positions.copyWithin(3 * (count + i), 3 * src, 3 * src + 3)
    normals.copyWithin(3 * (count + i), 3 * src, 3 * src + 3)
    uv.copyWithin(2 * (count + i), 2 * src, 2 * src + 2)
  }
  const drop = Math.max(70, 3 * step)
  copySkirts(positions, drop)
  geometry.setIndex(new BufferAttribute(indices, 1))
  geometry.setAttribute('position', new BufferAttribute(positions, 3))
  geometry.setAttribute('normal', new BufferAttribute(normals, 3))
  geometry.setAttribute('uv', new BufferAttribute(uv, 2))
  geometry.boundingBox = node.box.clone()
  geometry.boundingBox.min.y -= drop
  geometry.computeBoundingSphere()
  return { geometry, positions, drop }
}

export class TerrainTile {
  readonly mesh: Mesh<BufferGeometry, MeshStandardNodeMaterial>
  readonly node: TileNode
  private readonly positions: Float32Array
  private readonly bitmap: ImageBitmap
  private readonly drop: number
  private morph?: { start: number; from: Float32Array; to: Float32Array }

  constructor(
    node: TileNode,
    dem: Float32Array,
    bitmap: ImageBitmap,
    base: MeshStandardNodeMaterial,
    anisotropy: number,
  ) {
    const { geometry, positions, drop } = buildGeometry(node, dem)
    const material = base.clone()
    material.map = terrainTexture(bitmap, anisotropy)
    const mesh = new Mesh(geometry, material)
    mesh.name = node.id
    mesh.castShadow = mesh.receiveShadow = true
    mesh.visible = false
    mesh.matrixAutoUpdate = false
    this.mesh = mesh
    this.positions = positions
    this.bitmap = bitmap
    this.node = node
    this.drop = drop
  }

  heightAt(x: number, z: number) {
    const { box, step } = this.node
    return sampleSurface(this.positions, (x - box.min.x) / step, (z - box.min.z) / step)
  }

  // Blend newly selected children out of their parent. Update the actual mesh so
  // collision, picking and shadow passes all see the same intermediate surface.
  startMorph(parent: TerrainTile, now: number) {
    const from = new Float32Array(count)
    const to = new Float32Array(count)
    for (let i = 0; i < count; i++) {
      from[i] = parent.heightAt(this.positions[3 * i], this.positions[3 * i + 2])
      to[i] = this.positions[3 * i + 1]
    }
    this.morph = { from, to, start: now }
  }

  animate(now: number) {
    if (!this.morph) return false
    const { start, from, to } = this.morph
    const t = Math.min(1, (now - start) / 180)
    const blend = t * t * (3 - 2 * t)
    for (let i = 0; i < count; i++) this.positions[3 * i + 1] = from[i] + blend * (to[i] - from[i])
    copySkirts(this.positions, this.drop)
    this.mesh.geometry.attributes.position.needsUpdate = true
    if (t >= 1) this.morph = undefined
    return t < 1
  }

  dispose() {
    this.mesh.removeFromParent()
    this.mesh.material.map?.dispose()
    this.mesh.material.dispose()
    this.mesh.geometry.dispose()
    this.bitmap.close()
  }
}
