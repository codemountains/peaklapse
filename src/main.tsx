import { StrictMode, useEffect, useLayoutEffect, useRef } from 'react'
import { createRoot } from 'react-dom/client'
import './app/style.css'
import { Overlay } from './components/Overlay'
import { Engine } from './engine/Engine'
import { useSimulation } from './stores/simulation'
import { pointParameter } from './stores/share'

function Landscape() {
  const host = useRef<HTMLDivElement>(null)
  const area = useSimulation((s) => s.area)
  useEffect(() => {
    // Revisiting a search result should open the same mountain, without
    // carrying over the previous projection's camera or a stale shared time.
    return useSimulation.subscribe((state, previous) => {
      if (state.cameraCommand === previous.cameraCommand || state.cameraCommand?.action !== 'peak')
        return
      const url = new URL(location.href)
      const { area, point, forecast } = state
      for (const key of ['camera', 'view', 'time']) url.searchParams.delete(key)
      url.searchParams.set('area', area.id)
      url.searchParams.set('origin', area.peaks[0].id)
      url.searchParams.set('point', pointParameter(area, point))
      url.searchParams.set('model', forecast.model)
      history.replaceState(history.state, '', url)
    })
  }, [])

  // Remove the previous canvas and abort its outstanding tiles before paint.
  useLayoutEffect(() => {
    document.title = area.peaks[0].name + ' — Peaklapse'
    const engine = new Engine(host.current!)
    // StrictMode remounts synchronously. Never claim a GPU context for its probe.
    queueMicrotask(() => void engine.start())
    return () => engine.dispose()
  }, [area])
  return (
    <>
      <div className="landscape" ref={host} />
      <Overlay />
    </>
  )
}
const root = createRoot(document.getElementById('root')!)
root.render(
  <StrictMode>
    <Landscape />
  </StrictMode>,
)
if (import.meta.hot) import.meta.hot.dispose(() => root.unmount())
