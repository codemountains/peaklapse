import { useEffect, useState } from 'react'
import { Eye, LoaderCircle, TriangleAlert } from 'lucide-react'
import { useSimulation } from '../stores/simulation'
import { useForecast, usePlayback } from './clock'
import { models } from '../stores/forecast'
import { Heading } from './Heading'
import { MapTools } from './controls/MapTools'
import { Presets } from './controls/Presets'
import { Timeline } from './controls/Timeline'
import { SettingsPanel } from './panels/SettingsPanel'
import { DeveloperPanel } from './panels/DeveloperPanel'
import { DistributionPanel } from './panels/DistributionPanel'
import './overlay.css'

type Popup = 'settings' | 'weather' | 'view' | 'distribution' | null

function ForecastStatus() {
  const mock = useSimulation((s) => s.mock)
  const { field, series, model, error } = useSimulation((s) => s.forecast)
  if (mock || field) return null
  if (!series && !error)
    return (
      <div role="status" className="engine-status glass flex items-center gap-3">
        <LoaderCircle size={18} className="motion-safe:animate-spin" />
        {models[model]} の予報を取得中
      </div>
    )
  return (
    <div role="alert" className="forecast-error engine-status glass text-center">
      <h2>{error ?? 'この時刻は雲の描画に必要なデータが足りません'}</h2>
      <p>{models[model]} · 気象表示を停止中</p>
      <button type="button" onClick={() => void useSimulation.getState().loadForecast(model, true)}>
        再試行
      </button>
    </div>
  )
}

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
  if (status === 'ready' && !message) return <ForecastStatus />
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
  const mock = useSimulation((s) => s.mock)
  useForecast()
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
      // Keep the grid visible when scrubbing and moving the camera.
      if (popup === 'distribution') return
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
      {!hidden && (
        <Heading
          expanded={popup === 'distribution'}
          onGrid={() => {
            if (debug) closeDebug()
            setPopup(popup === 'distribution' ? null : 'distribution')
          }}
        />
      )}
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
            {popup === 'distribution' && <DistributionPanel close={() => setPopup(null)} />}
            {debug && <DeveloperPanel close={closeDebug} />}
          </>
        ))}
      <div className="source absolute flex items-center">
        {mock ? (
          <button
            type="button"
            onClick={() => {
              setPopup(null)
              if (debug) closeDebug()
              const state = useSimulation.getState()
              void state.loadForecast(state.forecast.model)
            }}
          >
            予報に戻る
          </button>
        ) : (
          <a href="https://open-meteo.com/" target="_blank" rel="noreferrer">
            Weather by Open-Meteo
          </a>
        )}
        <a
          href="https://maps.gsi.go.jp/development/ichiran.html"
          target="_blank"
          rel="noreferrer"
          title="国土地理院の標高タイルと全国最新写真を加工して作成"
        >
          地理院タイルを加工して作成
        </a>
      </div>
    </div>
  )
}
