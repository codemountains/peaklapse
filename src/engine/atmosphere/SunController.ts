import { getPosition, getTimes } from 'suncalc'
import { DirectionalLight, HemisphereLight, MathUtils, Vector3, Color, type Scene } from 'three/webgpu'
import { uniform } from 'three/tsl'
import { type Origin, yari } from '../../utils/geo'

export function jstTime(date: string, minutes: number) {
  return new Date(Date.parse(date + 'T00:00:00+09:00') + 60_000 * minutes)
}

export function daylightHours(date: string, origin = yari) {
  const events = getTimes(jstTime(date, 720), origin.lat, origin.lon, 0, 540)
  const minute = (d: Date | null) =>
    d
      ? (d.getUTCHours() * 60 + d.getUTCMinutes() + 540 + Math.round(d.getUTCSeconds() / 60)) % 1440
      : null
  return { sunrise: minute(events.sunrise), sunset: minute(events.sunset) }
}

export function sunPosition(date: string, minutes: number, origin = yari) {
  const { altitude, azimuth } = getPosition(jstTime(date, minutes), origin.lat, origin.lon)
  const az = MathUtils.degToRad(azimuth),
    alt = MathUtils.degToRad(altitude)
  return new Vector3(Math.sin(az) * Math.cos(alt), Math.sin(alt), -Math.cos(az) * Math.cos(alt))
}

const daylight = new Color(1, 0.895, 0.77)
const dawn = new Color(1, 0.238, 0.068)
const skyBlue = new Color(0.61, 0.71, 0.89)
const skyDawn = new Color(0.59, 0.62, 0.83)

export class SunController {
  readonly sun = new DirectionalLight()
  readonly ambient = new HemisphereLight()
  readonly direction = uniform(new Vector3())
  readonly lightColor = uniform(new Vector3())
  readonly day = uniform(1)
  readonly warmth = uniform(0)
  readonly direct = uniform(1)
  private prevTime = ''
  private prevShadow = false
  private readonly origin: Origin

  constructor(scene: Scene, size: number, origin = yari) {
    this.origin = origin
    const { sun, ambient } = this
    Object.assign(sun.shadow.camera, {
      left: -10500,
      right: 10500,
      top: 9600,
      bottom: -9600,
      near: 50,
      far: 39000,
    })
    sun.shadow.camera.updateProjectionMatrix()
    sun.shadow.mapSize.set(size, size)
    sun.shadow.bias = -0.00015
    sun.shadow.normalBias = 5
    sun.shadow.radius = 1.35
    sun.shadow.autoUpdate = false
    sun.shadow.intensity = 0.86
    sun.castShadow = true
    scene.add(sun, sun.target, ambient)
  }

  update(date: string, minutes: number, shadows: boolean, position: Vector3, dirty: boolean) {
    const { sun, ambient } = this
    const key = date + ' ' + Math.floor(minutes)
    const moved =
      Math.hypot(sun.target.position.x - position.x, sun.target.position.z - position.z) > 2800
    if (moved) sun.target.position.set(position.x, 2300, position.z)
    if (this.prevTime !== key) {
      const dir = this.direction.value.copy(sunPosition(date, minutes, this.origin))
      const day = (this.day.value = 0.065 + 0.935 * MathUtils.smoothstep(dir.y, -0.135, 0.08))
      const direct = (this.direct.value = MathUtils.smoothstep(dir.y, -0.01, 0.047))
      const warmth = (this.warmth.value =
        (1 - MathUtils.smoothstep(dir.y, -0.01, 0.32)) * MathUtils.smoothstep(dir.y, -0.135, -0.025))
      sun.color.lerpColors(daylight, dawn, warmth)
      sun.intensity = direct * (3.7 + 3.65 * warmth)
      this.lightColor.value.set(sun.color.r, sun.color.g, sun.color.b)
      ambient.color.lerpColors(skyBlue, skyDawn, warmth)
      ambient.groundColor.setRGB(0.28, 0.3, 0.39)
      ambient.intensity = day * (1.85 - 0.71 * warmth)
      this.prevTime = key
      dirty = true
    }
    sun.position.copy(sun.target.position).addScaledVector(this.direction.value, 19500)
    sun.shadow.intensity = shadows ? 0.86 : 0
    sun.shadow.needsUpdate = shadows && (dirty || moved || !this.prevShadow)
    this.prevShadow = shadows
  }

  dispose() {
    this.sun.dispose()
    this.ambient.dispose()
  }
}
