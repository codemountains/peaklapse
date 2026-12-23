import { Vector2 } from 'three/webgpu'
import { resolveClouds } from './nodes/Upsample'
import { CloudRenderer } from './clouds/CloudRenderer'
import type { CloudNoise } from './clouds/CloudNoise'
import type { WeatherRenderer } from './clouds/WeatherRenderer'
import { RenderPipeline, type WebGPURenderer, type Scene, type PerspectiveCamera } from 'three/webgpu'
import { Fn, pass, vec3, vec4, uniform } from 'three/tsl'
import { CameraRay } from './nodes/CameraRay'
import { AtmosphereRenderer } from './atmosphere/AtmosphereRenderer'
import { Precipitation } from './atmosphere/Precipitation'
import type { SunController } from './atmosphere/SunController'

export class LandscapePipeline {
  readonly clouds: CloudRenderer
  readonly resolution = uniform(new Vector2())
  readonly mode = uniform(0)
  readonly viewer = new CameraRay()
  readonly atmosphere: AtmosphereRenderer
  readonly precipitation = new Precipitation()
  private readonly pipeline: RenderPipeline
  private readonly terrain: ReturnType<typeof pass>
  constructor(
    renderer: WebGPURenderer,
    scene: Scene,
    camera: PerspectiveCamera,
    light: SunController,
    weather: WeatherRenderer,
    noise: CloudNoise,
  ) {
    const terrain = (this.terrain = pass(scene, camera))
    const color = terrain.getTextureNode()
    const viewZ = terrain.getViewZNode()
    const atmosphere = (this.atmosphere = new AtmosphereRenderer(light, this.viewer))
    const clouds = (this.clouds = new CloudRenderer(this.viewer, viewZ, atmosphere, weather, noise))
    this.pipeline = new RenderPipeline(
      renderer,
      Fn(() => {
        const { dir, cosine } = this.viewer.evaluate()
        const meters = viewZ.negate().div(cosine)
        const field = resolveClouds(clouds.buffer, terrain, this.resolution)
        const landscape = atmosphere.air(dir, meters, color.rgb)
        const hdr = this.precipitation.apply(
          field.rgb.add(landscape.mul(field.a)),
          this.viewer.origin,
          dir,
          meters,
          light.day,
        )
        const depth = vec3(meters.mul(0.00024).exp().reciprocal())
        const fog = vec3(field.a.oneMinus())
        return vec4(this.mode.equal(1).select(depth, this.mode.equal(2).select(fog, hdr)), 1)
      })(),
    )
  }

  render(camera: PerspectiveCamera) {
    this.viewer.update(camera)
    this.pipeline.render()
  }
  dispose() {
    this.clouds.dispose()
    this.pipeline.dispose()
    this.terrain.dispose()
  }
}
