import { useEffect } from 'react'
import { stopForecast, useSimulation } from '../stores/simulation'
import { currentHour, HOUR, japanTime, lastValidHour } from '../stores/forecast'

const pad = (n: number) => String(n).padStart(2, '0')

export function jstTime(minutes: number) {
  const rounded = Math.round(minutes)
  return `${pad(Math.floor(rounded / 60))}:${pad(rounded % 60)}`
}

export function jstStamp(ms: number) {
  const { date, minutes } = japanTime(ms)
  return date.slice(5).replace('-', '/') + ' ' + jstTime(minutes)
}

export function useForecast() {
  useEffect(() => {
    let disposed = false
    let timer: number | undefined
    const refresh = () => {
      if (disposed) return
      window.clearTimeout(timer)
      if (document.hidden) return
      timer = window.setTimeout(refresh, HOUR - (Date.now() % HOUR))
      const { mock, forecast, loadForecast } = useSimulation.getState()
      if (!mock && (!forecast.series || currentHour() !== forecast.startMs)) {
        void loadForecast(forecast.model)
      }
    }
    // Avoid a second network request during StrictMode's mount probe.
    queueMicrotask(refresh)
    document.addEventListener('visibilitychange', refresh)
    return () => {
      disposed = true
      window.clearTimeout(timer)
      document.removeEventListener('visibilitychange', refresh)
      stopForecast()
    }
  }, [])
}

export function usePlayback() {
  const playing = useSimulation((s) => s.playing)
  const mock = useSimulation((s) => s.mock)
  useEffect(() => {
    if (!playing) return
    let last = performance.now()
    let remainder = 0
    let handle: number
    function tick(now: number) {
      // Thirty simulated minutes a second, also for interpolated forecasts.
      remainder += Math.max(0, now - last) * 0.03
      last = now
      const whole = Math.floor(remainder)
      if (whole > 0) {
        remainder -= whole
        const state = useSimulation.getState()
        if (state.playing) {
          if (state.mock) state.advance(whole)
          else if (state.forecast.series) {
            // A slow frame may advance multiple minutes across the last usable hour.
            const end = lastValidHour(state.forecast.series)
            state.selectHour(Math.min(end, state.forecast.index + whole / 60), true)
          }
        }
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
  }, [playing, mock])
}
