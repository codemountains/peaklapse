import * as THREE from 'three/webgpu'

export async function createRenderer(canvas: HTMLCanvasElement, forceWebGL: boolean) {
  const renderer = new THREE.WebGPURenderer({
    canvas,
    forceWebGL,
    alpha: false,
    antialias: false,
    powerPreference: 'high-performance',
  })
  await renderer.init()
  renderer.shadowMap.enabled = true
  renderer.shadowMap.type = THREE.PCFShadowMap
  renderer.toneMapping = THREE.ACESFilmicToneMapping
  renderer.toneMappingExposure = 1
  renderer.outputColorSpace = THREE.SRGBColorSpace
  const webgpu = 'isWebGPUBackend' in renderer.backend && renderer.backend.isWebGPUBackend === true
  // r188's backend type does not expose GPUDevice.limits.
  const device = (
    renderer.backend as {
      device?: { limits?: { maxTextureDimension2D: number; maxTextureDimension3D: number } }
    }
  ).device
  const gl = webgpu ? null : canvas.getContext('webgl2')
  const maxSize: number =
    device?.limits?.maxTextureDimension2D ?? gl?.getParameter(gl.MAX_TEXTURE_SIZE) ?? 4096
  if ((device?.limits?.maxTextureDimension3D ?? gl?.getParameter(gl.MAX_3D_TEXTURE_SIZE) ?? 256) < 128) {
    await renderer.dispose()
    throw new Error('128³の3Dテクスチャを利用できません')
  }
  return {
    renderer,
    backend: webgpu ? 'WebGPU' : 'WebGL2',
    maxSize,
    anisotropy: Math.min(8, renderer.getMaxAnisotropy()),
    constrained: !webgpu || maxSize < 8192,
  }
}
