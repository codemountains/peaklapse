import { Matrix3, Vector2, Vector3, type PerspectiveCamera } from 'three/webgpu'
import { uniform, uv, vec3 } from 'three/tsl'

/** The postprocess quad has its own orthographic camera. Pass the real
 * viewer's basis explicitly. Quad UV (0,0) is top-left on both backends. */
export class CameraRay {
  readonly origin = uniform(new Vector3())
  readonly rotation = uniform(new Matrix3())
  readonly slope = uniform(new Vector2())

  update(camera: PerspectiveCamera) {
    this.origin.value.copy(camera.position)
    this.rotation.value.setFromMatrix4(camera.matrixWorld)
    const m = camera.projectionMatrix.elements
    this.slope.value.set(1 / m[0], -1 / m[5])
  }

  evaluate() {
    const view = vec3(uv().mul(2).sub(1).mul(this.slope), -1).normalize()
    return { dir: this.rotation.mul(view), cosine: view.z.negate() }
  }
}
