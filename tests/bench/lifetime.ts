import { WebGPURenderer } from 'three/webgpu'
import { Engine } from '../../src/engine/Engine'
import { useSimulation } from '../../src/stores/simulation'

async function main() {
  const host = document.querySelector<HTMLElement>('#viewer')!
  const released: { before: number; after: number; textures: number }[] = []
  // Test-only probe. Inspect real renderer counters on both sides of disposal.
  const dispose = WebGPURenderer.prototype.dispose
  WebGPURenderer.prototype.dispose = async function () {
    const { memory } = this.info
    const before = memory.total
    await dispose.call(this)
    released.push({ before, after: memory.total, textures: memory.textures })
  }
  const step = () => new Promise((resolve) => setTimeout(resolve, 90))
  const check = async (test: () => boolean) => {
    for (let i = 0; i < 170; i++) {
      if (test()) return
      await step()
    }
    throw new Error('タイムアウト ' + useSimulation.getState().message)
  }
  const results = []
  try {
    for (const gl of [false, true]) {
      const engine = new Engine(host, gl)
      await engine.start()
      const canvas = host.querySelector('canvas')!
      await check(() => canvas.dataset.pending === '0')
      const previous = released.length
      const inputs = []
      for (const quality of ['high', 'low', 'medium', 'high', 'low'] as const) {
        useSimulation.setState({ quality })
        await step()
        await step()
        await check(() => canvas.dataset.pending === '0')
        inputs.push(Number(canvas.dataset.tiles))
      }
      engine.dispose()
      await check(() => released.length > previous)
      results.push({
        backend: canvas.dataset.backend,
        inputs,
        canvases: host.querySelectorAll('canvas').length,
        ...released.at(-1),
      })
    }
  } finally {
    WebGPURenderer.prototype.dispose = dispose
  }
  document.querySelector('#report')!.textContent = JSON.stringify(results)
}
void main()
