import { useEffect } from 'react'
import { useSimulation } from '../stores/simulation'

const pad = (n: number) => String(n).padStart(2, '0')

export function jstTime(minutes: number) {
  const rounded = Math.round(minutes)
  return `${pad(Math.floor(rounded / 60))}:${pad(rounded % 60)}`
}

export function usePlayback() {
  const playing = useSimulation((s) => s.playing)
  useEffect(() => {
    if (!playing) return
    let last = performance.now()
    let remainder = 0
    let handle: number
    function tick(now: number) {
      remainder += Math.max(0, now - last) * 0.03 // Thirty simulated minutes per second.
      last = now
      const whole = Math.floor(remainder)
      if (whole > 0) {
        remainder -= whole
        const state = useSimulation.getState()
        if (state.playing) state.advance(whole)
      }
      handle = requestAnimationFrame(tick)
    }
    function resume() {
      cancelAnimationFrame(handle)
      if (!document.hidden) {
        last = performance.now()
        handle = requestAnimationFrame(tick)
      }
    }
    resume()
    document.addEventListener('visibilitychange', resume)
    return () => {
      document.removeEventListener('visibilitychange', resume)
      cancelAnimationFrame(handle)
    }
  }, [playing])
}
