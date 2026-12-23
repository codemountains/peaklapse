import { useEffect, useState } from 'react'
import { Eye, LoaderCircle, TriangleAlert } from 'lucide-react'
import { useSimulation } from '../stores/simulation'
import { usePlayback } from './clock'
import { Heading } from './Heading'
import { MapTools } from './controls/MapTools'
import { Presets } from './controls/Presets'
import { Timeline } from './controls/Timeline'
import { SettingsPanel } from './panels/SettingsPanel'
import { DeveloperPanel } from './panels/DeveloperPanel'
import './overlay.css'

type Popup = 'settings' | 'weather' | 'view' | null

function Status() {
  const status = useSimulation((s) => s.status)
  const message = useSimulation((s) => s.message)
  if (status === 'error')
    return (
      <div role="alert" className="engine-status glass text-center">
        <TriangleAlert size={22} className="mx-auto mb-3" />
        <h2>風景を表示できませんでした</h2>
        <p className="my-3">{message}</p>
        <button type="button" onClick={() => location.reload()}>
          再読み込み
        </button>
      </div>
    )
  if (status === 'ready' && !message) return null
  return (
    <div role="status" className={`engine-status glass flex items-center gap-3 ${status}`}>
      {status === 'loading' && <LoaderCircle size={18} className="motion-safe:animate-spin shrink-0" />}
      {message || '北アルプスの地形を読み込んでいます'}
    </div>
  )
}

function closeDebug() {
  useSimulation.setState({ debug: false, wireframe: false, visualization: 'normal' })
}

export function Overlay() {
  const [popup, setPopup] = useState<Popup>(null)
  const [hidden, setHidden] = useState(false)
  const debug = useSimulation((s) => s.debug)
  const ready = useSimulation((s) => s.status === 'ready')
  usePlayback()

  useEffect(() => {
    if (!popup && !debug && !hidden) return
    function escape(event: KeyboardEvent) {
      if (event.key !== 'Escape') return
      if (popup) {
        document.querySelector<HTMLButtonElement>(`[aria-controls="${popup}"]`)?.focus()
        setPopup(null)
      } else if (debug) closeDebug()
      else setHidden(false)
    }
    function outside(event: PointerEvent) {
      const scope = popup === 'settings' ? 'settings' : 'presets'
      if (popup && event.target instanceof Element && !event.target.closest(`[data-popup="${scope}"]`)) {
        setPopup(null)
      }
    }
    document.addEventListener('keydown', escape)
    document.addEventListener('pointerdown', outside)
    return () => {
      document.removeEventListener('keydown', escape)
      document.removeEventListener('pointerdown', outside)
    }
  }, [debug, hidden, popup])

  const settings = popup === 'settings'
  return (
    <div className="peak-ui fixed inset-0 z-10 select-none pointer-events-none">
      {!hidden && <Heading />}
      <Status />
      {ready &&
        (hidden ? (
          <button
            type="button"
            aria-label="操作パネルを表示"
            onClick={() => setHidden(false)}
            className="restore glass grid place-items-center"
          >
            <Eye size={18} />
          </button>
        ) : (
          <>
            <MapTools
              expanded={settings}
              onSettings={() => {
                if (debug) closeDebug()
                setPopup(settings ? null : 'settings')
              }}
              onHide={() => {
                setPopup(null)
                setHidden(true)
              }}
            />
            <div className="control-dock glass">
              <Timeline />
              <span className="divider" />
              <Presets
                active={popup === 'weather' || popup === 'view' ? popup : null}
                onOpen={setPopup}
              />
            </div>
            {settings && <SettingsPanel close={() => setPopup(null)} />}
            {debug && <DeveloperPanel close={closeDebug} />}
          </>
        ))}
      <a
        className="source absolute"
        href="https://maps.gsi.go.jp/development/ichiran.html"
        target="_blank"
        rel="noreferrer"
        title="国土地理院の標高タイルと全国最新写真を加工して作成"
      >
        地理院タイルを加工して作成
      </a>
    </div>
  )
}
