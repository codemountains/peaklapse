import {
  type Data3DTexture,
  FrontSide,
  LinearFilter,
  LinearMipmapLinearFilter,
  MeshStandardNodeMaterial,
  SRGBColorSpace,
  Texture,
} from 'three/webgpu'
import {
  materialColor,
  mix,
  normalViewGeometry,
  normalWorldGeometry,
  positionView,
  positionWorld,
  smoothstep,
  texture3D,
  vec3,
} from 'three/tsl'

export function terrainMaterial(detail?: Data3DTexture) {
  const material = new MeshStandardNodeMaterial({ roughness: 0.95, metalness: 0 })
  material.shadowSide = FrontSide
  // Lift the photographic shadows in linear space before the dynamic lights.
  const albedo = materialColor.rgb
  const lifted = mix(albedo, albedo.sqrt(), 0.21)
  material.colorNode = lifted
  if (detail) {
    // Sample the same volume in world metres on both sides of a tile seam.
    // Slightly tilt the strata and use incommensurate frequencies to avoid a
    // grid on vertical cliffs. This affects reflectance only, never DEM heights.
    const { x, y, z } = positionWorld
    const p = vec3(x, y.mul(1.55).add(x.mul(0.35)).sub(z.mul(0.19)), z)
    const range = positionView.length()
    const slope = smoothstep(0.18, 0.66, normalWorldGeometry.y.oneMinus())
    const strength = slope
      .mul(0.85)
      .add(0.15)
      .mul(smoothstep(1300, 4700, range).oneMinus())
    const blocks = texture3D(detail, p.mul(0.017)).r.sub(0.5)
    const cracks = texture3D(detail, p.zxy.mul(0.069).add(blocks.mul(0.08))).r.sub(0.5)
    const grit = texture3D(detail, p.yzx.mul(0.275))
      .r.sub(0.5)
      .mul(smoothstep(250, 1300, range).oneMinus())
    const relief = blocks.mul(1.5).add(cracks.mul(0.68)).add(grit.mul(0.21))
    const tone = blocks.mul(0.34).add(cracks.mul(0.49)).add(grit.mul(0.42))
    material.colorNode = lifted.mul(tone.mul(strength).add(1))

    // Surface gradient in view space. The metric derivatives preserve apparent
    // bump height across grazing angles and the near-to-far transition.
    const normal = normalViewGeometry
    const dx = positionView.dFdx(),
      dy = positionView.dFdy()
    const tx = dy.cross(normal),
      ty = normal.cross(dx)
    const determinant = dx.dot(tx)
    const gradient = tx.mul(relief.dFdx()).add(ty.mul(relief.dFdy()))
    const amount = strength.mul(determinant.sign()).div(determinant.abs().max(0.00001))
    material.normalNode = normal.sub(gradient.mul(amount)).normalize()
  }
  return material
}

export function terrainTexture(bitmap: ImageBitmap, anisotropy: number) {
  const map = new Texture(bitmap)
  map.flipY = false // The first row of both arrays is north (v = 0).
  map.colorSpace = SRGBColorSpace
  map.anisotropy = anisotropy
  map.minFilter = LinearMipmapLinearFilter
  map.magFilter = LinearFilter
  map.generateMipmaps = true
  map.needsUpdate = true
  return map
}
