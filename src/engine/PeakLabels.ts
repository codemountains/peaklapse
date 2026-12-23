import { Vector3, type PerspectiveCamera } from 'three/webgpu'
import type { SelectedPoint } from '../stores/share'
import type { MountainArea } from '../utils/geo'
import type { TerrainManager } from './terrain/TerrainManager'

export class PeakLabels {
  private readonly group = document.createElement('div')
  private readonly marker = document.createElement('span')
  private readonly selected = new Vector3()
  private readonly points: { target: Vector3; element: HTMLSpanElement }[]
  private readonly temp = new Vector3()
  private last = 0

  constructor(container: HTMLElement, area: MountainArea) {
    this.points = area.peaks
      .filter((p) => area.featured.includes(p.id))
      .map((p) => {
        const element = document.createElement('span')
        element.textContent = p.name + ' ' + p.elevation.toLocaleString('ja-JP') + ' m'
        this.group.append(element)
        return { target: new Vector3(p.x, p.elevation + 8, p.z), element }
      })
    this.group.className = 'summits'
    this.marker.className = 'selected-point'
    this.marker.setAttribute('aria-hidden', 'true')
    this.marker.hidden = true
    container.append(this.group, this.marker)
  }

  private project(target: Vector3, camera: PerspectiveCamera, terrain: TerrainManager) {
    const projected = this.temp.copy(target).project(camera)
    if (Math.abs(projected.z) > 1 || Math.abs(projected.x) > 1 || Math.abs(projected.y) > 1) return null
    const x = ((projected.x + 1) * innerWidth) / 2
    const y = ((1 - projected.y) * innerHeight) / 2
    for (let i = 1; i < 70; i++) {
      const p = this.temp.lerpVectors(camera.position, target, i / 70)
      if (terrain.heightAt(p.x, p.z) > p.y + 6) return null
    }
    return { x, y }
  }

  update(
    show: boolean,
    camera: PerspectiveCamera,
    terrain: TerrainManager,
    time: number,
    point: SelectedPoint | null,
  ) {
    this.group.hidden = !show
    if (!point) this.marker.hidden = true
    if (!show && !point) return
    if (time - this.last < 50) return
    this.last = time
    if (point) {
      const { x, z, elevation } = point
      this.selected.set(x, Math.max(elevation, terrain.heightAt(x, z)), z)
      const screen = this.project(this.selected, camera, terrain)
      this.marker.hidden = !screen
      if (screen) {
        this.marker.style.left = Math.round(screen.x) + 'px'
        this.marker.style.top = Math.round(screen.y) + 'px'
      }
    }
    if (!show) return
    const taken: number[][] = []
    for (const { target, element } of this.points) {
      const screen = this.project(target, camera, terrain)
      element.hidden = true
      if (!screen) continue
      const { x, y } = screen
      if (Math.abs(x / innerWidth - 0.5) > 0.47 || Math.abs(y / innerHeight - 0.5) > 0.45) continue
      if (taken.some(([a, b]) => Math.abs(a - x) < 130 && Math.abs(b - y) < 45)) continue
      taken.push([x, y])
      element.style.transform =
        'translate(' + Math.round(x) + 'px,' + Math.round(y) + 'px) translate(-50%,-155%)'
      element.hidden = false
    }
  }
  dispose() {
    this.group.remove()
    this.marker.remove()
  }
}
