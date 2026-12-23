import * as T from 'three/webgpu'
import { ivec2, positionLocal, textureLoad, transformNormalToView, uv, vec2, vec3 } from 'three/tsl'
import { type Manifest, TileNode, segments } from '../../src/engine/terrain/TerrainLOD'
import { buildGeometry } from '../../src/engine/terrain/TerrainTile'

const width = 1280
const height = 800

async function readTiles() {
  const source = '/assets/terrain/'
  const manifest: Manifest = await (await fetch(source + 'manifest.json')).json()
  const tiles = manifest.tiles.filter(
    (t) => t.z === 15 && t.x >= 28911 && t.x <= 28914 && t.y >= 12827 && t.y <= 12830,
  )
  if (tiles.length !== 16)
    throw Error('槍ヶ岳中心の Z15 データが必要です。pnpm data:prepare を実行してください。')
  return Promise.all(
    tiles.map(async (meta) => {
      const node = new TileNode(meta, manifest)
      const grid = new Float32Array(await (await fetch(source + node.id + '.bin')).arrayBuffer())
      return { node, grid }
    }),
  )
}

type TileSet = Awaited<ReturnType<typeof readTiles>>
type Path = 'mesh' | 'displacement'

// Isolate geometry costs. Both paths evaluate the same central differences,
// face winding, projection and lighting, without skirts or phototextures.
function makeScene(tiles: TileSet, path: Path) {
  const start = performance.now()
  const scene = new T.Scene()
  const sun = new T.DirectionalLight(0xffffff, 2)
  sun.position.set(2, 1, -1)
  scene.add(new T.AmbientLight(0xffffff, 0.6), sun)
  const patches: T.Mesh<T.BufferGeometry, T.MeshStandardNodeMaterial>[] = []
  const textures: T.DataTexture[] = []
  const extent = tiles[0].node.step * segments
  const plane =
    path === 'displacement'
      ? new T.PlaneGeometry(extent, extent, segments, segments).rotateX(-Math.PI / 2)
      : undefined
  for (const { node, grid } of tiles) {
    const material = new T.MeshStandardNodeMaterial({ roughness: 0.95 })
    const geometry = plane ?? buildGeometry(node, grid).geometry
    geometry.setDrawRange(0, segments * segments * 6)
    const mesh = new T.Mesh(geometry, material)
    mesh.frustumCulled = false
    if (plane) {
      const dem = new T.DataTexture(grid, segments + 3, segments + 3, T.RedFormat, T.FloatType)
      dem.needsUpdate = true
      textures.push(dem)
      const xy = ivec2(vec2(uv().x, uv().y.oneMinus()).mul(segments).add(1.5))
      const sample = (x: number, y: number) => textureLoad(dem, xy.add(ivec2(x, y))).r
      const normal = vec3(
        sample(-1, 0).sub(sample(1, 0)),
        node.step * 2,
        sample(0, -1).sub(sample(0, 1)),
      ).normalize()
      material.normalNode = transformNormalToView(normal).toVarying().normalize()
      material.positionNode = vec3(positionLocal.x, sample(0, 0), positionLocal.z)
      mesh.position.set(node.box.min.x + extent / 2, 0, node.box.min.z + extent / 2)
    }
    scene.add(mesh)
    patches.push(mesh)
  }
  return {
    scene,
    setup: performance.now() - start,
    dispose() {
      for (const t of textures) t.dispose()
      for (const patch of patches) {
        patch.material.dispose()
        if (!plane) patch.geometry.dispose()
      }
      plane?.dispose()
      sun.dispose()
    },
  }
}

function percentiles(numbers: number[]) {
  if (!numbers.length) return null
  const sorted = numbers.toSorted((a, b) => a - b)
  const at = (q: number) => +sorted[Math.floor(q * sorted.length)].toFixed(4)
  return { p50: at(0.5), p90: at(0.9) }
}

async function run() {
  const renderer = new T.WebGPURenderer({
    forceWebGL: location.search.includes('webgl'),
    powerPreference: 'high-performance',
  })
  await renderer.init()
  const backend = renderer.backend as unknown as {
    isWebGPUBackend?: boolean
    device?: { adapterInfo?: { vendor: string; architecture: string } }
  }
  const adapter = backend.device?.adapterInfo
  const target = new T.RenderTarget(width, height)
  renderer.setRenderTarget(target)
  renderer.info.autoReset = false
  const camera = new T.PerspectiveCamera(46, width / height, 0.7, 90000)
  camera.position.set(2160, 3410, -2260)
  camera.lookAt(-240, 2570, 1460)
  const tiles = await readTiles()
  const timer = new T.GPUTimer(renderer)
  function prepare(path: Path) {
    const setup = []
    for (let i = 0; i < 10; i++) {
      const attempt = makeScene(tiles, path)
      if (i >= 3) setup.push(attempt.setup)
      attempt.dispose()
    }
    return {
      ...makeScene(tiles, path),
      setup: percentiles(setup),
      cpu: [] as number[],
      gpu: [] as number[],
    }
  }
  const mesh = prepare('mesh'),
    displacement = prepare('displacement')
  const cases = [mesh, displacement]
  try {
    const frames = []
    for (const variant of cases) {
      for (let i = 0; i < 8; i++) renderer.render(variant.scene, camera)
      frames.push(await renderer.readRenderTargetPixelsAsync(target, 0, 0, width, height))
    }
    let total = 0,
      covered = 0
    for (let i = 0; i < frames[0].length; i += 4) {
      if (frames[0][i]) covered++
      for (let c = 0; c < 3; c++) total += Math.abs(frames[0][i + c] - frames[1][i + c])
    }
    const meanAbsoluteError = total / (width * height * 3)
    if (covered < width * height * 0.1 || meanAbsoluteError > 1)
      throw Error('描画一致検証失敗 ' + JSON.stringify({ covered, meanAbsoluteError }))
    const rounds = 80
    for (let i = 0; i < rounds; i++) {
      cases.reverse()
      for (const v of cases) {
        renderer.info.reset()
        timer.begin()
        const start = performance.now()
        renderer.render(v.scene, camera)
        v.cpu.push(performance.now() - start)
        const measurement = await timer.end()
        if (measurement) v.gpu.push(measurement.delta)
        else await renderer.waitForGPU()
      }
    }
    const report = (v: typeof mesh) => ({
      setupMs: v.setup,
      cpuMs: percentiles(v.cpu),
      gpuMs: percentiles(v.gpu),
    })
    return {
      backend: backend.isWebGPUBackend ? 'WebGPU' : 'WebGL2',
      adapter: adapter ? [adapter.vendor, adapter.architecture] : null,
      width,
      height,
      rounds,
      covered,
      meanAbsoluteError,
      calls: renderer.info.render.drawCalls,
      triangles: renderer.info.render.triangles,
      mesh: report(mesh),
      displacement: report(displacement),
    }
  } finally {
    renderer.setRenderTarget(null)
    target.dispose()
    for (const v of cases) v.dispose()
    await renderer.dispose()
  }
}

const result = document.querySelector('pre')!
run()
  .then((report) => {
    result.textContent = JSON.stringify(report, null, 2)
  })
  .catch((error) => {
    result.textContent = String(error)
    console.error(error)
  })
  .finally(() => {
    result.dataset.ready = 'true'
  })
