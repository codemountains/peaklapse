import { MathUtils, Raycaster, Vector2, Vector3, type PerspectiveCamera } from 'three/webgpu'
import { defaultArea, type MountainArea, type Peak } from '../../utils/geo'
import {
  aimed,
  cameraLimits,
  cameraPreset,
  cameraRadius,
  peakOverview,
  type CameraPreset,
  type Pose,
} from './CameraPresets'
import { avoidTerrain, eyeHeight, pickTerrain, type Surface } from './TerrainCollision'

const { clamp, degToRad, radToDeg } = MathUtils
const shortest = (angle: number) => Math.atan2(Math.sin(angle), Math.cos(angle))
const clone = (pose: Pose): Pose => ({ ...pose, eye: pose.eye.clone() })

function direction(pose: Pose, out: Vector3) {
  const c = Math.cos(pose.pitch)
  return out.set(Math.sin(pose.yaw) * c, Math.sin(pose.pitch), -Math.cos(pose.yaw) * c)
}

export function interpolate(out: Pose, start: Pose, end: Pose, t: number) {
  out.eye.lerpVectors(start.eye, end.eye, t)
  out.yaw = start.yaw + shortest(end.yaw - start.yaw) * t
  out.pitch = start.pitch + (end.pitch - start.pitch) * t
  out.distance = start.distance + (end.distance - start.distance) * t
}

interface Flight {
  start: Pose
  duration: number
  elapsed: number
  lift: number
}

interface Options {
  area?: MountainArea
  peak?: Peak
  view?: CameraPreset
  pose?: Pose | null
  picking?: () => boolean
  onPick?: (point: Vector3 | null) => void
}

export class CameraController {
  private readonly camera: PerspectiveCamera
  private readonly canvas: HTMLCanvasElement
  private readonly terrain: Surface
  private readonly area: MountainArea
  private readonly radius: number
  private readonly pointer = new Map<number, Vector2>()
  private readonly lifetime = new AbortController()
  private readonly current: Pose
  private goal: Pose
  private readonly raycaster = new Raycaster()
  private readonly forward = new Vector3()
  private readonly options: Options
  private tapping = false
  private sharedAltitude?: number
  private flight?: Flight
  private perched = false
  private readonly reduced = globalThis.matchMedia?.('(prefers-reduced-motion: reduce)').matches

  constructor(
    camera: PerspectiveCamera,
    canvas: HTMLCanvasElement,
    terrain: Surface,
    initial: Options = {},
  ) {
    this.camera = camera
    this.canvas = canvas
    this.terrain = terrain
    this.options = initial
    this.area = initial.area ?? defaultArea
    this.radius = cameraRadius(this.area)
    if (initial.pose) this.current = clone(initial.pose)
    else if (initial.peak && initial.peak.id !== this.area.peaks[0].id)
      this.current = peakOverview(initial.peak, this.area)
    else {
      this.current = cameraPreset(initial.view ?? 'sea', camera.aspect < 1, this.area)
      this.perched = initial.view === 'summit'
    }
    this.sharedAltitude = initial.pose?.eye.y
    this.goal = clone(this.current)
    this.update(0)
    const options = { signal: this.lifetime.signal }
    canvas.style.touchAction = 'none'
    canvas.addEventListener('pointerdown', this.onDown, options)
    canvas.addEventListener('pointermove', this.onMove, options)
    canvas.addEventListener('pointerup', this.onUp, options)
    canvas.addEventListener('pointercancel', this.onUp, options)
    canvas.addEventListener('lostpointercapture', this.onUp, options)
    canvas.addEventListener('contextmenu', (e) => e.preventDefault(), options)
    canvas.addEventListener('wheel', this.onWheel, { ...options, passive: false })
    canvas.addEventListener('dblclick', this.onDoubleClick, options)
  }

  get heading() {
    return (radToDeg(shortest(this.current.yaw)) + 360) % 360
  }

  // Capture the rendered pose, including a partially completed camera flight.
  snapshot() {
    const pose = clone(this.current)
    pose.yaw = shortest(pose.yaw)
    return pose
  }

  selectCenter() {
    const { left, top, width, height } = this.canvas.getBoundingClientRect()
    this.options.onPick?.(this.pick(left + width / 2, top + height / 2))
  }

  get moving() {
    return (
      !!this.flight ||
      this.pointer.size > 0 ||
      this.goal.eye.distanceToSquared(this.current.eye) > 0.04 ||
      Math.abs(shortest(this.goal.yaw - this.current.yaw)) > 0.0002 ||
      Math.abs(this.goal.pitch - this.current.pitch) > 0.0002
    )
  }

  flyTo(preset: CameraPreset) {
    this.perched = preset === 'summit'
    this.begin(cameraPreset(preset, this.camera.aspect < 1, this.area), 1.7)
  }

  flyToPeak(peak: Peak) {
    if (peak.id === this.area.peaks[0].id) return this.reset()
    this.perched = false
    this.begin(peakOverview(peak, this.area), 1.7)
  }

  reset() {
    this.flyTo('sea')
  }

  north() {
    this.interrupt()
    this.orbit(-shortest(this.goal.yaw), 0)
    this.begin(this.goal, 0.9)
  }

  private begin(goal: Pose, duration: number) {
    this.sharedAltitude = undefined
    this.goal = goal
    this.flight = {
      start: clone(this.current),
      duration: this.reduced ? 0 : duration,
      elapsed: 0,
      lift: Math.min(1600, this.current.eye.distanceTo(goal.eye) * 0.23),
    }
  }

  private interrupt() {
    this.sharedAltitude = undefined
    if (this.flight) this.goal = clone(this.current)
    this.flight = undefined
    this.perched = false
  }

  update(seconds: number) {
    const { goal, current, camera, terrain, flight } = this
    // Coarse terrain can initially cover a shared viewpoint. Retain its requested
    // altitude as finer tiles arrive, while applying collision checks each frame.
    if (this.sharedAltitude !== undefined) goal.eye.y = this.sharedAltitude
    if (this.perched) goal.eye.y = terrain.heightAt(goal.eye.x, goal.eye.z) + eyeHeight
    avoidTerrain(terrain, goal.eye, this.radius)
    if (flight) {
      flight.elapsed += seconds
      const t = flight.duration ? Math.min(1, flight.elapsed / flight.duration) : 1
      const progress = t * t * (3 - 2 * t)
      interpolate(current, flight.start, goal, progress)
      current.eye.y += Math.sin(Math.PI * progress) * flight.lift
      if (t === 1) this.flight = undefined
    } else {
      interpolate(current, current, goal, 1 - Math.exp(-seconds * 13))
    }
    avoidTerrain(terrain, current.eye, this.radius)
    camera.position.copy(current.eye)
    camera.rotation.set(current.pitch, -current.yaw, 0, 'YXZ')
    camera.updateMatrixWorld()
  }

  private pick(x: number, y: number) {
    const rect = this.canvas.getBoundingClientRect()
    const ndc = new Vector2(
      (2 * (x - rect.left)) / rect.width - 1,
      1 - (2 * (y - rect.top)) / rect.height,
    )
    this.raycaster.setFromCamera(ndc, this.camera)
    return pickTerrain(this.terrain, this.raycaster.ray)
  }

  private pan(dx: number, dy: number) {
    const { yaw, eye, distance } = this.goal
    const height = Math.max(30, eye.y - this.terrain.heightAt(eye.x, eye.z))
    const radius = clamp(height * 3, 100, distance)
    const factor = (2 * Math.tan(degToRad(this.camera.fov) / 2) * radius) / this.canvas.clientHeight
    const s = Math.sin(yaw),
      c = Math.cos(yaw)
    eye.x += (-dx * c + dy * s) * factor
    eye.z += (-dx * s - dy * c) * factor
  }

  private orbit(dYaw: number, dPitch: number) {
    const pose = this.goal
    // At a summit or looking uphill, pan the view around the eye instead.
    const pivot = pose.pitch < 0 && pose.eye.y - this.terrain.heightAt(pose.eye.x, pose.eye.z) > 15
    if (pivot) pose.eye.addScaledVector(direction(pose, this.forward), pose.distance)
    pose.yaw += dYaw
    pose.pitch = clamp(pose.pitch + dPitch, degToRad(-88), degToRad(75))
    if (pivot) pose.eye.addScaledVector(direction(pose, this.forward), -pose.distance)
  }

  private zoom(scale: number, x: number, y: number) {
    const pose = this.goal
    const anchor =
      this.pick(x, y) ?? direction(pose, this.forward).multiplyScalar(pose.distance).add(pose.eye)
    const distance = clamp(pose.distance * scale, cameraLimits.minDistance, cameraLimits.maxDistance)
    pose.eye.lerp(anchor, 1 - distance / pose.distance)
    pose.distance = distance
  }

  private onDown = (e: PointerEvent) => {
    if (e.button !== 0 && e.button !== 2) return
    this.tapping = this.pointer.size === 0 && e.button === 0 && !e.ctrlKey && !!this.options.picking?.()
    if (!this.tapping) this.interrupt()
    this.canvas.setPointerCapture(e.pointerId)
    this.pointer.set(e.pointerId, new Vector2(e.clientX, e.clientY))
  }

  private onUp = (e: PointerEvent) => {
    const start = this.pointer.get(e.pointerId)
    if (!start) return
    this.pointer.delete(e.pointerId)
    if (
      this.tapping &&
      e.type === 'pointerup' &&
      this.options.picking?.() &&
      Math.hypot(e.clientX - start.x, e.clientY - start.y) < 6
    )
      this.options.onPick?.(this.pick(e.clientX, e.clientY))
    this.tapping = false
  }

  private onMove = (e: PointerEvent) => {
    const prev = this.pointer.get(e.pointerId)
    if (!prev) return
    const dx = e.clientX - prev.x
    const dy = e.clientY - prev.y
    if (this.tapping) {
      if (Math.hypot(dx, dy) < 6) return
      this.tapping = false
      this.interrupt()
    }
    if (this.pointer.size === 2) {
      const other = [...this.pointer.values()].find((p) => p !== prev)!
      const a = prev.x - other.x,
        b = prev.y - other.y
      const start = Math.hypot(a, b),
        end = Math.hypot(a + dx, b + dy)
      if (start > 5 && end > 5) {
        this.zoom(start / end, (e.clientX + other.x) / 2, (e.clientY + other.y) / 2)
        this.orbit(shortest(Math.atan2(b, a) - Math.atan2(b + dy, a + dx)), dy * 0.0025)
      }
    } else if (this.pointer.size === 1) {
      if (e.buttons & 2 || e.ctrlKey) this.orbit(-dx * 0.005, dy * 0.004)
      else this.pan(dx, dy)
    }
    prev.set(e.clientX, e.clientY)
  }

  private onWheel = (e: WheelEvent) => {
    e.preventDefault()
    this.interrupt()
    const unit = e.deltaMode === 1 ? 16 : e.deltaMode === 2 ? this.canvas.clientHeight : 1
    this.zoom(
      Math.exp(clamp(e.deltaY * unit * (e.ctrlKey ? 0.009 : 0.0015), -0.6, 0.6)),
      e.clientX,
      e.clientY,
    )
  }

  private onDoubleClick = (e: MouseEvent) => {
    const point = this.pick(e.clientX, e.clientY)
    if (!point) return
    this.interrupt()
    const distance = Math.max(80, point.distanceTo(this.current.eye) * 0.46)
    const angle = clamp(this.current.pitch, -1.2, -0.21)
    const eye = direction({ ...this.current, pitch: angle }, this.forward)
      .clone()
      .multiplyScalar(-distance)
      .add(point)
    this.begin(aimed(eye, point), 1.1)
  }

  dispose() {
    this.lifetime.abort()
    this.pointer.clear()
  }
}
