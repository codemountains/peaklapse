import { useEffect, useState } from 'react'
import { Crosshair, Eye, LoaderCircle, TriangleAlert, X } from 'lucide-react'
import { useSimulation } from '../stores/simulation'
import { useForecast, usePlayback } from './clock'
import { lastValidHour, models } from '../stores/forecast'
import { ForecastLimit } from './ForecastLimit'
import { Heading } from './Heading'
import { MountainPicker } from './MountainPicker'
import { MapTools } from './controls/MapTools'
import { Presets } from './controls/Presets'
import { Timeline } from './controls/Timeline'
import { SettingsPanel } from './panels/SettingsPanel'
import { DeveloperPanel } from './panels/DeveloperPanel'
import { DistributionPanel } from './panels/DistributionPanel'
import { ComparisonPanel } from './panels/ComparisonPanel'
import './overlay.css'

type Popup = 'settings' | 'weather' | 'view' | 'distribution' | null

function ForecastStatus() {
  const mock = useSimulation((s) => s.mock)
  const picking = useSimulation((s) => s.picking)
  const { field, series, model, error, outOfRange } = useSimulation((s) => s.forecast)
  if (mock || picking || field) return null
  if (series && outOfRange && lastValidHour(series) >= 0)
    return (
      <div role="alert" className="forecast-error forecast-limit engine-status glass text-center">
        <h2>{models[model]} の予報範囲外です</h2>
        <p>
          <ForecastLimit series={series} suffix=" JST まで" /> · 気象表示を停止中
        </p>
        <button type="button" onClick={() => useSimulation.getState().selectHour(lastValidHour(series))}>
          最終時刻に移動
        </button>
      </div>
    )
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
  const area = useSimulation((s) => s.area)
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
      {message || `${area.name}の地形を読み込んでいます`}
    </div>
  )
}

function closeDebug() {
  useSimulation.setState({ debug: false, wireframe: false, visualization: 'normal' })
}

function closeComparison() {
  useSimulation.getState().setComparing(false)
  requestAnimationFrame(() => document.getElementById('compare-trigger')?.focus())
}

function Notice() {
  const notice = useSimulation((s) => s.notice)
  if (!notice) return null
  return (
    <div className="share-notice glass flex items-center" role="status">
      {notice}
      <button
        aria-label="お知らせを閉じる"
        type="button"
        onClick={() => useSimulation.setState({ notice: '' })}
      >
        <X size={16} />
      </button>
    </div>
  )
}

function stopPicking() {
  useSimulation.setState({ picking: false, notice: '' })
}

export function Overlay() {
  const [searching, setSearching] = useState(false)
  const [popup, setPopup] = useState<Popup>(null)
  const [hidden, setHidden] = useState(false)
  const debug = useSimulation((s) => s.debug)
  const ready = useSimulation((s) => s.status === 'ready')
  const mock = useSimulation((s) => s.mock)
  const comparing = useSimulation((s) => s.comparing)
  const picking = useSimulation((s) => s.picking)
  useForecast()
  usePlayback()

  useEffect(() => {
    function escape(event: KeyboardEvent) {
      if (event.key !== 'Escape') return
      if (picking) stopPicking()
      else if (useSimulation.getState().notice) useSimulation.setState({ notice: '' })
      else if (popup) {
        document.querySelector<HTMLButtonElement>(`[aria-controls="${popup}"]`)?.focus()
        setPopup(null)
      } else if (comparing) closeComparison()
      else if (debug) closeDebug()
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
  }, [debug, comparing, picking, popup])

  const settings = popup === 'settings'
  return (
    <div
      className={`peak-ui fixed inset-0 z-10 select-none pointer-events-none ${mock ? '' : 'forecasting'}`}
    >
      {!hidden && !picking && (
        <Heading
          expanded={popup === 'distribution'}
          onSearch={() => {
            if (debug) closeDebug()
            setPopup(null)
            useSimulation.setState({ playing: false })
            setSearching(true)
          }}
          onCompare={() => {
            if (debug) closeDebug()
            setPopup(null)
            useSimulation.getState().setComparing(!comparing)
          }}
          onGrid={() => {
            if (debug) closeDebug()
            if (comparing) useSimulation.getState().setComparing(false)
            setPopup(popup === 'distribution' ? null : 'distribution')
          }}
        />
      )}
      <MountainPicker open={searching} onClose={() => setSearching(false)} />
      <Status />
      <Notice />
      {picking && (
        <>
          <div className="pick-instruction glass flex items-center" role="status">
            地形をタップ、または Enter で中央を選択
            <button type="button" onClick={stopPicking}>
              中止
            </button>
          </div>
          <Crosshair className="pick-target" size={28} aria-hidden="true" />
        </>
      )}
      {ready &&
        !picking &&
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
                if (comparing) useSimulation.getState().setComparing(false)
                setPopup(settings ? null : 'settings')
              }}
              onHide={() => {
                if (comparing) useSimulation.getState().setComparing(false)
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
            {comparing && <ComparisonPanel close={closeComparison} />}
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
