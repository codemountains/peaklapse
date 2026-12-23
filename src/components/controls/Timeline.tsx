import { Clock3, CloudRain, Pause, Play, Sunrise, Sunset, Thermometer, Wind } from 'lucide-react'
import { memo, useRef } from 'react'
import { useSimulation } from '../../stores/simulation'
import { HOUR, LAST_HOUR, japanTime } from '../../stores/forecast'
import type { ForecastRegion } from '../../weather/openMeteo'
import { hourlyWeather, pointWeather } from '../../weather/point'
import { jstStamp, jstTime } from '../clock'
import { daylightHours } from '../../engine/atmosphere/SunController'
import './timeline.css'

const metrics = [
  { key: 'temperatureC', label: '気温', unit: '°C', Icon: Thermometer },
  { key: 'windSpeedMs', label: '風速', unit: 'm/s', Icon: Wind },
  { key: 'precipitationMm', label: '1時間降水量', unit: 'mm', Icon: CloudRain },
] as const

// The three rows share an hourly x-axis but have independent vertical scales.
// A gap is missing data, while a baseline bar means a known dry hour.
const Trends = memo(function Trends({ series }: { series: ForecastRegion }) {
  const point = useSimulation((s) => s.point)
  const hours = hourlyWeather(series, point)
  return (
    <div className="forecast-trends">
      {metrics.map(({ key, label, unit }) => {
        const values = hours.map((h) => h[key])
        const known = values.filter((v) => v !== null)
        const min = Math.min(...known)
        const max = Math.max(...known)
        const base = key === 'temperatureC' ? min : 0
        const range = max - base
        const description = known.length
          ? `最低 ${min.toFixed(1)} ${unit}、最高 ${max.toFixed(1)} ${unit}、欠損 ${hours.length - known.length} 件`
          : 'データなし'
        let path = ''
        values.forEach((v, hour) => {
          if (v === null) return
          const height = range ? ((v - base) / range) * 80 : key === 'temperatureC' ? 40 : 0
          if (key === 'precipitationMm') {
            path += `M${hour - 0.35} 95h0.7v-${height + 6}h-0.7Z`
          } else {
            const start = hour === 0 || values[hour - 1] === null
            path += `${start ? 'M' : 'L'}${hour} ${90 - height}${start ? 'l0 0' : ''}`
          }
        })
        return (
          <svg
            key={key}
            role="img"
            aria-label={`${label}の推移、${description}`}
            className={key}
            viewBox={`0 0 ${LAST_HOUR} 100`}
            preserveAspectRatio="none"
          >
            <path
              d={path}
              vectorEffect="non-scaling-stroke"
              strokeWidth={1.75}
              strokeLinecap="round"
              strokeLinejoin="round"
              fill={key === 'precipitationMm' ? 'currentColor' : 'none'}
              stroke={key === 'precipitationMm' ? 'none' : 'currentColor'}
            />
          </svg>
        )
      })}
    </div>
  )
})

function localInput(ms: number) {
  const { date, minutes } = japanTime(ms)
  return `${date}T${jstTime(minutes)}`
}

function TimeJump({ startMs, disabled }: { startMs: number; disabled: boolean }) {
  const dialog = useRef<HTMLDialogElement>(null)
  const input = useRef<HTMLInputElement>(null)
  const endMs = startMs + LAST_HOUR * HOUR
  return (
    <>
      <button
        type="button"
        aria-label="時刻を指定"
        title="時刻を指定"
        className="jump-control"
        disabled={disabled}
        onClick={() => {
          useSimulation.setState({ playing: false })
          const { index } = useSimulation.getState().forecast
          input.current!.value = localInput(startMs + Math.round(index * HOUR))
          dialog.current!.showModal()
        }}
      >
        <Clock3 size={16} />
        <span>時刻</span>
      </button>
      <dialog
        ref={dialog}
        aria-label="時刻を指定"
        className="time-jump"
        onKeyDown={(event) => {
          if (event.key === 'Escape') event.stopPropagation()
        }}
      >
        <form
          method="dialog"
          onSubmit={() => {
            // datetime-local has no time zone. Always interpret the input in Japan.
            const ms = Date.parse(input.current!.value + '+09:00')
            useSimulation.getState().selectHour((ms - startMs) / HOUR)
          }}
        >
          <label>
            予報日時（日本時間）
            <input
              type="datetime-local"
              ref={input}
              min={localInput(startMs)}
              max={localInput(endMs)}
              step="60"
              required
            />
          </label>
          <p>
            {jstStamp(startMs)} 〜 {jstStamp(endMs)}
          </p>
          <div className="flex justify-end gap-2">
            <button type="button" onClick={() => dialog.current?.close()}>
              キャンセル
            </button>
            <button type="submit" disabled={disabled}>
              移動
            </button>
          </div>
        </form>
      </dialog>
    </>
  )
}

function SolarMarker({ at, dawn, start }: { at: number | null; dawn?: boolean; start?: number }) {
  if (at === null || !Number.isFinite(at)) return null
  const Icon = dawn ? Sunrise : Sunset
  const forecast = start !== undefined
  const delta = at - (start ?? 0)
  if (forecast && (delta < 0 || delta > LAST_HOUR * 60)) return null
  const index = delta / 60
  const event = dawn ? '日の出' : '日の入り'
  const label = `${event} ${jstTime(at)}に移動`
  const position = forecast ? delta / (LAST_HOUR * 60) : at / 1440
  return (
    <button
      type="button"
      className="solar-marker flex items-center gap-1"
      style={{ left: `clamp(30px, ${position * 100}%, 100% - 30px)` }}
      aria-label={label}
      title={label}
      onClick={() => {
        const state = useSimulation.getState()
        if (forecast) state.selectHour(index)
        else state.setMinutes(at)
      }}
    >
      <Icon size={15} />
      <span>{jstTime(at)}</span>
    </button>
  )
}

const SolarEvents = memo(function SolarEvents({ startMs }: { startMs: number }) {
  const origin = useSimulation((s) => s.area.peaks[0])
  const { date, minutes } = japanTime(startMs)
  const today = daylightHours(date, origin)
  const next = daylightHours(japanTime(startMs + 24 * HOUR).date, origin)
  return (
    <>
      <SolarMarker dawn at={today.sunrise} start={minutes} />
      <SolarMarker at={today.sunset} start={minutes} />
      <SolarMarker dawn at={next.sunrise} start={minutes - 1440} />
      <SolarMarker at={next.sunset} start={minutes - 1440} />
    </>
  )
})

export function Timeline() {
  const playing = useSimulation((s) => s.playing)
  const minutes = useSimulation((s) => s.minutes)
  const sunrise = useSimulation((s) => s.sunrise)
  const sunset = useSimulation((s) => s.sunset)
  const mock = useSimulation((s) => s.mock)
  const { index, startMs, series, field } = useSimulation((s) => s.forecast)
  const point = useSimulation((s) => s.point)
  const reading = pointWeather(field, point)
  const action = playing ? '一時停止' : '時刻を再生'
  const value = mock ? minutes : index
  const max = mock ? 1439 : LAST_HOUR
  const position = `${(value / max) * 100}%`
  const label = mock ? jstTime(minutes) : jstStamp(startMs + Math.round(index * HOUR))
  const Icon = playing ? Pause : Play
  function togglePlay() {
    if (!mock && !playing && index === LAST_HOUR) useSimulation.getState().selectHour(0, true)
    else useSimulation.setState({ playing: !playing })
  }
  const play = (
    <button
      type="button"
      className="play-control grid place-items-center"
      onClick={togglePlay}
      disabled={!mock && !series}
      aria-label={action}
      title={action}
    >
      <Icon size={17} className={playing ? '' : 'ml-0.5'} fill="currentColor" />
    </button>
  )
  return (
    <div className={`timeline flex items-center ${mock ? 'mock-timeline' : 'forecast-timeline'}`}>
      {mock ? (
        play
      ) : (
        <div className="time-values">
          <strong title={point.name}>{point.name}</strong>
          {metrics.map(({ key, label, unit, Icon }) => (
            <span key={key} className={key} title={label}>
              <Icon size={15} aria-hidden />
              <span className="sr-only">{label}</span>
              {reading[key]?.toFixed(1) ?? '—'} <small>{unit}</small>
            </span>
          ))}
          <div className="time-actions">
            {play}
            <TimeJump startMs={startMs} disabled={!series} />
          </div>
        </div>
      )}
      <div className="time-track relative grow">
        {mock ? (
          <>
            <SolarMarker dawn at={sunrise} />
            <SolarMarker at={sunset} />
          </>
        ) : (
          series && <SolarEvents startMs={startMs} />
        )}
        {!mock && series && <Trends series={series} />}
        <div className="rail" aria-hidden="true">
          <div style={{ width: position }} />
        </div>
        <input
          type="range"
          aria-label={mock ? 'シミュレーション時刻' : '予報対象時刻'}
          aria-description={mock ? undefined : '矢印キーで1時間、Shiftと矢印キーで1分移動'}
          aria-valuetext={`${label} JST`}
          min={0}
          step={mock ? 1 : 'any'}
          max={max}
          value={value}
          disabled={!mock && !series}
          onKeyDown={(event) => {
            if (mock) return
            const direction = ['ArrowRight', 'ArrowUp'].includes(event.key)
              ? 1
              : ['ArrowLeft', 'ArrowDown'].includes(event.key)
                ? -1
                : 0
            if (!direction) return
            event.preventDefault()
            useSimulation.getState().selectHour(index + direction * (event.shiftKey ? 1 / 60 : 1))
          }}
          onChange={({ currentTarget }) => {
            const state = useSimulation.getState()
            if (mock) state.setMinutes(currentTarget.valueAsNumber)
            else state.selectHour(currentTarget.valueAsNumber)
          }}
        />
        <span
          className="scrub-time"
          style={{ left: `clamp(40px, ${position}, 100% - 40px)` }}
          aria-hidden="true"
        >
          {label}
        </span>
        <div className="time-ticks absolute inset-x-0 bottom-0" aria-hidden="true">
          {(mock ? [0, 6, 12, 18, 24] : [0, 6, 12, 18, LAST_HOUR]).map((hour) => (
            <span key={hour} style={{ left: `${(100 * hour) / (mock ? 24 : LAST_HOUR)}%` }}>
              {jstTime(mock ? hour * 60 : japanTime(startMs + hour * HOUR).minutes)}
            </span>
          ))}
        </div>
      </div>
    </div>
  )
}
