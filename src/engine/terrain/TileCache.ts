import type { TileNode } from './TerrainLOD'
import type { TerrainTile } from './TerrainTile'

export class TileCache {
  readonly entries = new Map<TileNode, TerrainTile>()
  bytes = 0

  set(node: TileNode, tile: TerrainTile) {
    this.entries.set(node, tile)
    this.bytes += node.bytes
  }

  // Ordered Map: tiles that just became inactive remain cached for a return visit.
  retain(required: Set<TileNode>, limit: number) {
    for (const node of required) {
      const tile = this.entries.get(node)
      if (!tile) continue
      this.entries.delete(node)
      this.entries.set(node, tile)
    }
    for (const [node, tile] of this.entries) {
      if (this.bytes <= limit) break
      if (required.has(node)) continue
      tile.dispose()
      this.entries.delete(node)
      this.bytes -= node.bytes
    }
  }

  dispose() {
    for (const tile of this.entries.values()) tile.dispose()
    this.entries.clear()
    this.bytes = 0
  }
}
