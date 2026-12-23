import type { Node } from 'three/webgpu'
import { float, mix, smoothstep, uv, vec2, vec4, type pass, type rtt } from 'three/tsl'

/** Reconstruct premultiplied scattering and transmittance together. Weight
 * nine adjacent cloud texels by the terrain depth seen by their own rays. */
export function resolveClouds(
  buffer: ReturnType<typeof rtt>,
  terrain: ReturnType<typeof pass>,
  size: Node<'vec2'>,
) {
  const depth = terrain.getTextureNode('depth')
  const pos = uv().mul(size).sub(0.5)
  const texel = pos.round().add(0.5)
  const f = pos.sub(pos.round())
  const sum = vec4(0).toVar()
  const weight = float(0).toVar()
  // Perspective depth = a + b / viewZ. This remains well-conditioned at
  // long distances without doing a second matrix inversion per sample.
  const z = depth.r
  for (let y = -1; y <= 1; y++)
    for (let x = -1; x <= 1; x++) {
      const coord = texel.add(vec2(x, y)).div(size)
      const difference = depth.sample(coord).r.sub(z).abs().div(z.oneMinus().abs().add(0.000008))
      const match = smoothstep(0.018, 0.135, difference).oneMinus()
      const delta = f.sub(vec2(x, y))
      const w = match.mul(delta.dot(delta).mul(-1.04).exp())
      sum.addAssign(buffer.sample(coord).mul(w))
      weight.addAssign(w)
    }
  // At a one-pixel silhouette all four neighbours can belong to the background.
  const fallback = mix(vec4(0, 0, 0, 1), buffer, smoothstep(0.9998, 0.99999, z))
  return mix(fallback, sum.div(weight.max(0.0001)), smoothstep(0.001, 0.05, weight))
}
