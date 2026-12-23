import type { Quality } from '../../stores/simulation'

// Decrease only after repeated slow, stationary windows. A slow upload, a
// background tab or a single camera flight must not change the user's preset.
// Recovery is manual (reselect quality / resize) to avoid oscillating RT sizes.
export class CloudResolution {
  private slow = 0
  private factor = 1

  reset() {
    this.slow = 0
    this.factor = 1
  }

  observe(frameMs: number, mobile: boolean, busy: boolean) {
    if (busy || frameMs <= (mobile ? 37 : 21)) {
      this.slow = 0
      return
    }
    if (++this.slow >= 3) {
      this.factor = Math.max(0.5, this.factor - 0.125)
      this.slow = 0
    }
  }

  apply(scale: number) {
    return Math.max(0.25, scale * this.factor)
  }
}

export function pixelRatio(
  width: number,
  height: number,
  quality: Quality,
  mobile: boolean,
  dpr: number,
  limit: number,
) {
  const pixels = { low: 950000, medium: 1700000, high: 3600000 }[quality]
  return Math.min(
    dpr,
    mobile ? 1.6 : 1.5,
    Math.sqrt(pixels / (width * height)),
    limit / width,
    limit / height,
  )
}
