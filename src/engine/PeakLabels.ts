import { Vector3, type PerspectiveCamera } from 'three/webgpu'
import { peaks } from '../utils/geo'
import type { TerrainManager } from './terrain/TerrainManager'

export class PeakLabels {
  private readonly group = document.createElement('div')
  private readonly points = peaks.map((p) => {
    const element = document.createElement('span')
    element.textContent = p.name + ' ' + p.elevation.toLocaleString('ja-JP') + ' m'
    this.group.append(element)
    return { target: new Vector3(p.x, p.elevation + 8, p.z), element }
  })
  private readonly temp = new Vector3()
  private last = 0

  constructor(container: HTMLElement) {
    this.group.className = 'summits'
    container.append(this.group)
  }
  update(show: boolean, camera: PerspectiveCamera, terrain: TerrainManager, time: number) {
    if (!show) {
      this.group.hidden = true
      return
    }
    if (time - this.last < 50) return
    this.last = time
    this.group.hidden = false
    const taken: number[][] = []
    for (const { target, element } of this.points) {
      const projected = this.temp.copy(target).project(camera)
      element.hidden = true
      if (Math.abs(projected.z) > 1 || Math.abs(projected.x) > 0.94 || Math.abs(projected.y) > 0.9)
        continue
      const x = ((projected.x + 1) * innerWidth) / 2,
        y = ((1 - projected.y) * innerHeight) / 2
      if (taken.some(([a, b]) => Math.abs(a - x) < 130 && Math.abs(b - y) < 45)) continue
      let hidden = false
      for (let i = 1; i < 70; i++) {
        const p = this.temp.lerpVectors(camera.position, target, i / 70)
        if (terrain.heightAt(p.x, p.z) > p.y + 6) {
          hidden = true
          break
        }
      }
      if (hidden) continue
      taken.push([x, y])
      element.style.transform =
        'translate(' + Math.round(x) + 'px,' + Math.round(y) + 'px) translate(-50%,-155%)'
      element.hidden = false
    }
  }
  dispose() {
    this.group.remove()
  }
}
