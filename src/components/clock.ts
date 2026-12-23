import { useEffect } from 'react'
import { stopForecast, useSimulation } from '../stores/simulation'
import { currentHour, japanTime } from '../stores/forecast'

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
    const refresh = (initial = false) => {
      const { mock, forecast, loadForecast } = useSimulation.getState()
      if (disposed || mock || (!initial && document.hidden)) return
      if (initial || currentHour() !== forecast.startMs) void loadForecast(forecast.model)
    }
    // Avoid a second network request during StrictMode's mount probe.
    queueMicrotask(() => refresh(true))
    const resume = () => refresh()
    const timer = window.setInterval(resume, 60_000)
    document.addEventListener('visibilitychange', resume)
    return () => {
      disposed = true
      window.clearInterval(timer)
      document.removeEventListener('visibilitychange', resume)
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
      // One forecast sample every two seconds. Demo ticks in minutes.
      remainder += Math.max(0, now - last) * (mock ? 0.03 : 0.0005)
      last = now
      const whole = Math.floor(remainder)
      if (whole > 0) {
        remainder -= whole
        const state = useSimulation.getState()
        if (state.playing) {
          if (state.mock) state.advance(whole)
          else state.selectHour(state.forecast.index + whole, true)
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
