import { useEffect, useState } from 'react'
import { EyeOff, Maximize, Minimize, RotateCcw, SlidersHorizontal } from 'lucide-react'
import { INITIAL_VIEW, useSimulation } from '../../stores/simulation'
import { ShareButton } from './ShareButton'

function Compass() {
  const heading = useSimulation((s) => s.heading)
  return (
    <button
      className="compass glass grid place-items-center"
      type="button"
      aria-label="北を向く"
      title="北を向く"
      onClick={() => useSimulation.getState().pointNorth()}
    >
      <svg viewBox="0 0 52 52" aria-hidden="true" style={{ transform: `rotate(${-heading}deg)` }}>
        <circle
          cx="26"
          cy="26"
          r="22"
          fill="none"
          stroke="currentColor"
          strokeOpacity=".45"
          strokeDasharray="1 4.76"
        />
        <text x="26" y="13" textAnchor="middle" fontSize="9" fontWeight="600" fill="currentColor">
          N
        </text>
        <path d="M26 15 32 28 26 26 20 28Z" fill="#ffac86" />
        <path d="M26 39 32 28 26 26 20 28Z" fill="currentColor" />
      </svg>
    </button>
  )
}

function ScreenButton({ hide }: { hide: () => void }) {
  const [fullscreen, setFullscreen] = useState(Boolean(document.fullscreenElement))
  const [enabled, setEnabled] = useState(Boolean(document.fullscreenEnabled))
  useEffect(() => {
    const change = () => setFullscreen(Boolean(document.fullscreenElement))
    document.addEventListener('fullscreenchange', change)
    return () => document.removeEventListener('fullscreenchange', change)
  }, [])

  const action = !enabled
    ? '操作パネルを隠す（全画面非対応）'
    : fullscreen
      ? '全画面を終了'
      : '全画面表示'
  const Icon = !enabled ? EyeOff : fullscreen ? Minimize : Maximize
  async function toggle() {
    if (!enabled) return hide()
    try {
      if (document.fullscreenElement) await document.exitFullscreen()
      else await document.documentElement.requestFullscreen()
    } catch {
      setEnabled(false)
    }
  }
  return (
    <button type="button" title={action} aria-label={action} onClick={toggle}>
      <Icon size={18} />
    </button>
  )
}

interface Props {
  expanded: boolean
  onSettings: () => void
  onHide: () => void
}

export function MapTools({ expanded, onSettings, onHide }: Props) {
  const mock = useSimulation((s) => s.mock)
  return (
    <nav className="map-tools absolute flex items-center" aria-label="マップ操作">
      <Compass />
      <div className="map-buttons glass flex">
        <button
          type="button"
          title="カメラをリセット"
          aria-label="カメラをリセット"
          onClick={() => useSimulation.getState().setView(INITIAL_VIEW)}
        >
          <RotateCcw size={18} />
        </button>
        <button
          type="button"
          data-popup="settings"
          title="設定"
          aria-label="設定"
          aria-expanded={expanded}
          aria-controls={expanded ? 'settings' : undefined}
          onClick={onSettings}
        >
          <SlidersHorizontal size={18} />
        </button>
        {!mock && <ShareButton />}
        <ScreenButton hide={onHide} />
      </div>
    </nav>
  )
}
