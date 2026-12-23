import { it, expect } from 'vitest'
import { PerspectiveCamera, Vector3, WebGPUCoordinateSystem, WebGLCoordinateSystem } from 'three/webgpu'
import { CameraRay } from '../src/engine/nodes/CameraRay'

for (const system of [WebGPUCoordinateSystem, WebGLCoordinateSystem]) {
  it('画面四隅でView Zから復元したレイ長が実距離に一致する ' + system, () => {
    const camera = new PerspectiveCamera(46, 1.87, 0.7, 90000)
    camera.coordinateSystem = system
    camera.position.set(1373, 3300, -2296)
    camera.lookAt(-95, 3100, 0)
    camera.updateProjectionMatrix()
    camera.updateMatrixWorld()
    const ray = new CameraRay()
    ray.update(camera)
    for (const u of [0, 0.5, 1])
      for (const v of [0, 0.5, 1]) {
        const view = new Vector3(
          (2 * u - 1) * ray.slope.value.x,
          (2 * v - 1) * ray.slope.value.y,
          -1,
        ).normalize()
        const point = view
          .clone()
          .applyMatrix3(ray.rotation.value)
          .multiplyScalar(5838)
          .add(ray.origin.value)
        const projected = point.clone().project(camera)
        const z = point.clone().applyMatrix4(camera.matrixWorldInverse).z
        expect(z / view.z).toBeCloseTo(5838, 6)
        expect(projected.x).toBeCloseTo(2 * u - 1)
        expect(projected.y).toBeCloseTo(1 - 2 * v)
      }
  })
}
