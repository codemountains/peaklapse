import { StrictMode, useEffect, useRef } from 'react'
import { createRoot } from 'react-dom/client'
import './app/style.css'
import { Overlay } from './components/Overlay'
import { Engine } from './engine/Engine'

function Landscape() {
  const host = useRef<HTMLDivElement>(null)
  useEffect(() => {
    const engine = new Engine(host.current!)
    // StrictMode remounts synchronously. Never claim a GPU context for its probe.
    queueMicrotask(() => void engine.start())
    return () => engine.dispose()
  }, [])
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
