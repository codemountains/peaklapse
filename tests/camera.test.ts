import { it, expect } from 'vitest'
import { PerspectiveCamera, Ray, Vector3 } from 'three/webgpu'
import { CameraController } from '../src/engine/camera/CameraController'
import { cameraPreset, summit } from '../src/engine/camera/CameraPresets'
import { pickTerrain } from '../src/engine/camera/TerrainCollision'

const plateau = { heightAt: () => 2600 }

function setup(terrain = plateau, options?: ConstructorParameters<typeof CameraController>[3]) {
  const canvas = Object.assign(new EventTarget(), {
    style: {},
    clientHeight: 800,
    getBoundingClientRect: () => ({ left: 0, top: 0, width: 1200, height: 800 }),
    setPointerCapture() {},
  }) as unknown as HTMLCanvasElement
  const camera = new PerspectiveCamera(46, 1.5, 0.7, 90000)
  const controls = new CameraController(camera, canvas, terrain, options)
  return { canvas, camera, controls }
}

it('飛行中の視点を復元しても、カメラの位置と向きが変わらない', () => {
  const original = setup()
  original.controls.flyTo('summit')
  original.controls.update(0.8)
  const pose = original.controls.snapshot()
  const restored = setup(plateau, { pose, view: 'summit' })
  restored.controls.update(1)
  expect(restored.camera.position.distanceTo(original.camera.position)).toBeLessThan(1e-6)
  expect(restored.camera.quaternion.angleTo(original.camera.quaternion)).toBeLessThan(1e-6)
  original.controls.update(1)
  expect(restored.camera.position.distanceTo(original.camera.position)).toBeGreaterThan(100)
  expect(restored.camera.position).toEqual(pose.eye)
  original.controls.dispose()
  restored.controls.dispose()
})

it('粗いDEMが共有視点を覆っても、高精細なタイルの到着後に元の高さへ戻る', () => {
  let altitude = 3100
  const pose = cameraPreset('sea', false)
  const { camera, controls } = setup({ heightAt: () => altitude }, { pose })
  expect(camera.position.y).toBeCloseTo(altitude + 1.7)
  altitude = 3000
  controls.update(1)
  expect(camera.position.y).toBeCloseTo(pose.eye.y)
  controls.flyTo('summit')
  controls.update(2)
  expect(camera.position.y).toBeCloseTo(altitude + 1.7)
  controls.dispose()
})

it('地形選択はタップと中央指定を同じレイで処理し、ドラッグ・ピンチ・中断を除外する', () => {
  const hits: (Vector3 | null)[] = []
  const { controls, canvas } = setup(plateau, { picking: () => true, onPick: (hit) => hits.push(hit) })
  function pointer(type: string, pointerId = 1, clientX = 600) {
    canvas.dispatchEvent(
      Object.assign(new Event(type), { pointerId, clientX, clientY: 400, button: 0, buttons: 1 }),
    )
  }
  controls.selectCenter()
  pointer('pointerdown')
  pointer('pointermove', 1, 602)
  pointer('pointerup')
  expect(hits[0]!.y).toBeCloseTo(2600, 2)
  expect(hits[1]).toEqual(hits[0])
  pointer('pointerdown')
  pointer('pointermove', 1, 645)
  pointer('pointerup')
  pointer('pointerdown')
  pointer('pointerdown', 2, 700)
  pointer('pointerup', 2, 700)
  pointer('pointerup')
  pointer('pointerdown')
  pointer('pointercancel')
  pointer('pointerup')
  expect(hits).toHaveLength(2)
  controls.dispose()
})

it('最初の地表交差点をレイの実距離で解決する', () => {
  const origin = new Vector3(0, 3000, 0)
  expect(pickTerrain(plateau, new Ray(origin, new Vector3(0, 1, 0)))).toBeNull()
  const point = pickTerrain(plateau, new Ray(origin, new Vector3(0.6, -0.8, 0)))!
  expect(point.y).toBeCloseTo(2600, 2)
  expect(point.x).toBeCloseTo(300, 2)
})

it('山頂飛行中に地表を横切らず、着地後も現在のLODから1.7mを確保する', () => {
  let elevation = 3100
  const { controls, camera } = setup({ heightAt: () => elevation })
  controls.flyTo('summit')
  expect(controls.moving).toBe(true)
  for (let i = 0; i < 110; i++) {
    elevation = i > 24 && i < 74 ? 3800 : 3160
    controls.update(1 / 60)
    expect(camera.position.y).toBeGreaterThanOrEqual(elevation + 1.7)
  }
  expect(controls.moving).toBe(false)
  expect(camera.position.x).toBeCloseTo(summit.x)
  expect(camera.position.y).toBeCloseTo(3161.7)
  elevation = 3176
  controls.update(1 / 60)
  expect(camera.position.y).toBeCloseTo(3177.7)
  controls.north()
  controls.update(1)
  expect(controls.heading).toBeCloseTo(0)
  controls.dispose()
})

it('フレーム率によらずズーム中心を維持し、破棄後はホイールを無視する', () => {
  const wheel = () => Object.assign(new Event('wheel'), { deltaY: -100, clientX: 600, clientY: 400 })
  const positions = [30, 120].map((fps) => {
    const { canvas, camera, controls } = setup()
    const before = camera.position.clone()
    const forward = camera.getWorldDirection(new Vector3())
    canvas.dispatchEvent(wheel())
    for (let i = 0; i < fps; i++) controls.update(1 / fps)
    const end = camera.position.clone()
    expect(end.distanceTo(before)).toBeGreaterThan(1)
    expect(end.clone().sub(before).normalize().dot(forward)).toBeCloseTo(1, 6)
    controls.dispose()
    canvas.dispatchEvent(wheel())
    controls.update(1)
    expect(camera.position.distanceTo(end)).toBeLessThan(0.01)
    return end
  })
  expect(positions[0].distanceTo(positions[1])).toBeLessThan(0.001)
})

it('右ドラッグと2本指操作で向きが変化しリセットで復元する', () => {
  const { controls, canvas } = setup()
  const start = controls.heading
  function pointer(type: string, id: number, x: number, y: number, right = false) {
    canvas.dispatchEvent(
      Object.assign(new Event(type), {
        pointerId: id,
        clientX: x,
        clientY: y,
        button: right ? 2 : 0,
        buttons: right ? 2 : 1,
      }),
    )
  }
  pointer('pointerdown', 1, 600, 400, true)
  pointer('pointermove', 1, 620, 400, true)
  pointer('pointerup', 1, 620, 400, true)
  controls.update(1)
  const rotated = controls.heading
  expect(rotated).not.toBeCloseTo(start)
  pointer('pointerdown', 2, 500, 400)
  pointer('pointerdown', 3, 700, 400)
  pointer('pointermove', 3, 750, 460)
  pointer('pointerup', 2, 500, 400)
  pointer('pointerup', 3, 750, 460)
  controls.update(1)
  expect(controls.heading).not.toBeCloseTo(rotated)
  controls.reset()
  controls.update(2)
  expect(controls.heading).toBeCloseTo(start)
  controls.dispose()
})
