import { GPUTimer, type WebGPURenderer } from 'three/webgpu'

export class FrameMeter {
  private readonly timer: GPUTimer
  private last = 0
  private count = 0
  private cpu = 0
  private sampling = false
  private pending = false
  private gpu: number | null = null
  private readonly renderer: WebGPURenderer

  constructor(renderer: WebGPURenderer) {
    this.renderer = renderer
    this.timer = new GPUTimer(renderer)
  }

  begin(time: number, debug: boolean) {
    if (!this.last || time - this.last > 2000) {
      this.last = time
      this.count = this.cpu = 0
    }
    this.sampling = debug && !this.pending && this.count % 12 === 0
    if (this.sampling) this.timer.begin()
  }

  end(time: number) {
    if (this.sampling) {
      this.pending = true
      this.timer
        .end()
        .then((result) => {
          this.gpu = result?.delta ?? null
        })
        .catch(() => {
          this.gpu = null
        })
        .finally(() => {
          this.pending = false
        })
    }
    this.cpu += performance.now() - time
    this.count++
    const elapsed = time - this.last
    if (elapsed < 500) return
    const { memory, render } = this.renderer.info
    const stats = {
      frameMs: elapsed / this.count,
      fps: (1000 * this.count) / elapsed,
      cpuMs: this.cpu / this.count,
      gpuMs: this.gpu,
      calls: render.drawCalls,
      triangles: render.triangles,
      textures: memory.textures,
      memoryMB: memory.total / 1048576,
    }
    this.last = time
    this.cpu = this.count = 0
    return stats
  }
}
