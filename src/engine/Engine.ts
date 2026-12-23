import { CloudResolution, pixelRatio } from './performance/Resolution'
import { PerspectiveCamera, Scene } from 'three/webgpu'
import { createRenderer } from './Renderer'
import { LandscapePipeline } from './RenderPipeline'
import { SunController, daylightHours } from './atmosphere/SunController'
import { TerrainManager } from './terrain/TerrainManager'
import { CameraController } from './camera/CameraController'
import { WeatherRenderer } from './clouds/WeatherRenderer'
import { loadNoise } from './clouds/CloudNoise'
import { shadeTerrain } from './clouds/CloudShadow'
import { FrameMeter } from './performance/FrameMeter'
import { useSimulation, type Quality } from '../stores/simulation'
import { PeakLabels } from './PeakLabels'
import { verticalSample } from '../weather/cloudLayer'

const views = ['aerial', 'summit', 'hotaka', 'sea', 'valley'] as const
const { getState, setState } = useSimulation
const noClouds = { base: 0, top: 1, coverage: 0, density: 0, windDirection: 0, windSpeed: 0 }

export class Engine {
  private readonly lifetime = new AbortController()
  private readonly cleanup: (() => void)[] = []
  private readonly canvas = document.createElement('canvas')
  private readonly host: HTMLElement
  private readonly fallback: boolean
  private replacement?: Engine

  constructor(
    host: HTMLElement,
    fallback = new URLSearchParams(location.search).get('backend') === 'webgl2',
  ) {
    this.host = host
    this.fallback = fallback
  }

  private fail = (error: unknown) => {
    if (this.lifetime.signal.aborted) return
    const message = error instanceof Error ? error.message : String(error)
    console.error(error)
    this.dispose()
    setState({ status: 'error', message })
  }

  async start() {
    const { signal } = this.lifetime
    const { canvas, host } = this
    if (signal.aborted) return
    setState({ status: 'loading', message: '' })
    canvas.setAttribute('aria-label', '北アルプスの3Dビュー')
    host.append(canvas)
    try {
      const { renderer, backend, maxSize, anisotropy, constrained } = await createRenderer(
        canvas,
        this.fallback,
      )
      if (signal.aborted) {
        await renderer.dispose()
        return
      }
      this.cleanup.push(() => {
        void renderer.dispose().catch(console.error)
      })
      const mobile = matchMedia('(pointer:coarse), (max-width:767px)').matches
      const size = constrained || mobile ? 2048 : 4096
      renderer.onDeviceLost = ({ message }) => {
        if (signal.aborted) return
        if (this.fallback || backend === 'WebGL2') {
          this.fail(new Error('GPU 接続が失われました。' + message))
          return
        }
        this.dispose()
        this.replacement = new Engine(host, true)
        void this.replacement.start()
      }
      renderer.onError = (message) => {
        queueMicrotask(() => this.fail(new Error(message)))
      }
      canvas.dataset.backend = backend
      setState({
        stats: { backend },
        quality: constrained && getState().quality === 'high' ? 'medium' : getState().quality,
      })

      const scene = new Scene()
      const camera = new PerspectiveCamera(46, innerWidth / innerHeight, 0.7, 90000)
      const sun = new SunController(scene, size)
      const weather = new WeatherRenderer()
      this.cleanup.push(() => weather.dispose())
      const meter = new FrameMeter(renderer)
      const resolution = new CloudResolution()
      this.cleanup.push(() => sun.dispose())
      const noise = await loadNoise(signal)
      signal.throwIfAborted()
      this.cleanup.push(() => Object.values(noise).forEach((t) => t.dispose()))
      const terrain = new TerrainManager(
        scene,
        (m) => shadeTerrain(m, weather, noise, sun),
        anisotropy,
        noise.detail,
      )
      this.cleanup.push(() => terrain.dispose())
      await terrain.init()
      signal.throwIfAborted()

      const controls = new CameraController(camera, canvas, terrain)
      const labels = new PeakLabels(host)
      this.cleanup.push(
        () => controls.dispose(),
        () => labels.dispose(),
      )
      const pipeline = new LandscapePipeline(renderer, scene, camera, sun, weather, noise)
      this.cleanup.push(() => pipeline.dispose())
      const clouds = pipeline.clouds.buffer
      let resized = true,
        prevQuality: Quality | undefined
      window.addEventListener(
        'resize',
        () => {
          resized = true
        },
        { signal },
      )
      let prev = 0,
        command = 0,
        date = '',
        lastRead = 0,
        shadowDirty = true,
        wasPending = true,
        visible = 0
      let previousMotion = 0
      const frame = () => {
        if (signal.aborted || document.hidden) return
        const now = performance.now()
        const dt = Math.min(0.1, (now - prev) / 1000)
        prev = now
        const state = getState()
        const { quality } = state
        meter.begin(now, state.debug)
        if (resized || quality !== prevQuality) {
          resized = false
          prevQuality = quality
          const w = Math.max(1, innerWidth),
            h = Math.max(1, innerHeight)
          camera.aspect = w / h
          camera.updateProjectionMatrix()
          resolution.reset()
          const ratio = pixelRatio(w, h, quality, mobile, devicePixelRatio, maxSize)
          renderer.setPixelRatio(ratio)
          renderer.setSize(w, h, false)
        }
        if (date !== state.date) {
          date = state.date
          setState(daylightHours(date))
        }
        if (state.cameraCommand && state.cameraCommand.id !== command) {
          command = state.cameraCommand.id
          if (state.cameraCommand.action === 'north') controls.north()
          else controls.flyTo(views[state.view])
        }

        terrain.update(camera, canvas.height, quality, state.wireframe)
        controls.update(dt)
        const stats = terrain.stats
        const moving = controls.moving
        if (moving) previousMotion = now
        const interactive = now - previousMotion < 160 && previousMotion > 0
        const level = interactive ? (quality === 'high' ? 'medium' : 'low') : quality
        const profile = state.mock ? null : state.forecast.profile
        const desired = weather.update(
          state.mock ? state.clouds : (state.forecast.layer ?? noClouds),
          dt,
          level,
          state.cloudShadows,
          profile,
          state.mock ? 0 : state.forecast.index,
        )
        const scale = Math.max(
          1 / Math.max(1, Math.min(canvas.width, canvas.height)),
          resolution.apply(desired),
        )
        if (scale !== clouds.getResolutionScale()) clouds.setResolutionScale(scale)
        const pending = stats.pending > 0
        shadowDirty = shadowDirty || stats.visible !== visible || wasPending
        visible = stats.visible
        wasPending = pending
        sun.update(date, state.minutes, state.terrainShadows, camera.position, shadowDirty)
        shadowDirty = false
        const sample = state.forecast.sample
        if (profile && sample) {
          const { humidity, windX, windZ } = verticalSample(profile, camera.position.y)
          pipeline.atmosphere.haze.value = humidity === null ? 1 : 0.55 + 1.6 * (humidity / 100) ** 3
          pipeline.precipitation.update(
            sample.precipitationMm,
            sample.snowfallCm,
            state.forecast.index * 2,
            profile.layers.at(-1)?.top ?? profile.top,
            windX,
            windZ,
          )
        } else {
          pipeline.atmosphere.haze.value = state.haze
          pipeline.precipitation.update(null, null, 0, 0, 0, 0)
        }
        pipeline.atmosphere.refinement.value = level === 'low' ? 0 : level === 'medium' ? 0.7 : 1
        pipeline.mode.value =
          state.visualization === 'depth' ? 1 : state.visualization === 'density' ? 2 : 0
        pipeline.resolution.value.set(
          Math.floor(canvas.width * scale),
          Math.floor(canvas.height * scale),
        )
        pipeline.render(camera)
        labels.update(state.labels, camera, terrain, now)
        if (now - lastRead > 50) {
          lastRead = now
          const { x, y, z } = camera.position
          Object.assign(canvas.dataset, {
            x,
            z,
            altitude: y,
            heading: controls.heading,
            tiles: stats.tiles,
            pending: stats.pending,
            moving: interactive,
            clearance: y - terrain.heightAt(x, z),
          })
          if (state.status === 'loading' && (!pending || stats.tiles > 40)) setState({ status: 'ready' })
          if (Math.abs(state.heading - controls.heading) > 0.05) setState({ heading: controls.heading })
        }
        const report = meter.end(now)
        if (report) {
          resolution.observe(report.frameMs, mobile, pending || interactive)
          const rt = clouds.renderTarget!
          setState({
            stats: {
              ...report,
              backend,
              tiles: stats.tiles,
              raySteps: weather.steps.value,
              lightSteps: weather.lightSteps.value,
              cloudResolution: rt.width + ' × ' + rt.height,
            },
          })
        }
      }
      this.cleanup.push(() => {
        void renderer.setAnimationLoop(null)
      })
      await renderer.setAnimationLoop(() => {
        try {
          frame()
        } catch (error) {
          this.fail(error)
        }
      })
    } catch (error) {
      this.fail(error)
    }
  }

  dispose() {
    this.replacement?.dispose()
    if (this.lifetime.signal.aborted) return
    this.lifetime.abort()
    for (const release of this.cleanup.reverse()) release()
    this.cleanup.length = 0
    this.canvas.remove()
  }
}
