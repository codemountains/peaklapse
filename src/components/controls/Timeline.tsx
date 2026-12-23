import { Clock3, CloudRain, Pause, Play, Sunrise, Sunset, Thermometer, Wind } from 'lucide-react'
import { memo, useRef } from 'react'
import { useSimulation } from '../../stores/simulation'
import { HOUR, LAST_HOUR, japanTime, lastValidHour, models } from '../../stores/forecast'
import type { ForecastRegion } from '../../weather/openMeteo'
import { hourlyWeather, pointWeather } from '../../weather/point'
import { jstStamp, jstTime } from '../clock'
import { ForecastLimit } from '../ForecastLimit'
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

const TimeJump = memo(function TimeJump({
  startMs,
  series,
}: {
  startMs: number
  series: ForecastRegion | null
}) {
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
        disabled={!series}
        onClick={() => {
          useSimulation.setState({ playing: false })
          const { index } = useSimulation.getState().forecast
          input.current!.value = localInput(startMs + Math.round(index * HOUR))
          dialog.current!.showModal()
        }}
      >
        <Clock3 size={16} />
        <span>日時</span>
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
            選択範囲 {jstStamp(startMs)} 〜 {jstStamp(endMs)}
            {series && (
              <>
                <br />
                {models[series.model]} <ForecastLimit series={series} suffix="まで" />
              </>
            )}
          </p>
          <div className="flex justify-end gap-2">
            <button type="button" onClick={() => dialog.current?.close()}>
              キャンセル
            </button>
            <button type="submit" disabled={!series}>
              移動
            </button>
          </div>
        </form>
      </dialog>
    </>
  )
})

function SolarMarker({ at, dawn, dayStart }: { at: number | null; dawn?: boolean; dayStart?: number }) {
  if (at === null || !Number.isFinite(at)) return null
  const Icon = dawn ? Sunrise : Sunset
  const forecast = dayStart !== undefined
  const index = (dayStart ?? 0) + at / 60
  if (forecast && (index < 0 || index > LAST_HOUR)) return null
  const event = dawn ? '日の出' : '日の入り'
  const label = `${event} ${jstTime(at)}に移動`
  return (
    <button
      type="button"
      className="solar-marker flex items-center gap-1"
      style={forecast ? undefined : { left: `clamp(30px, ${(at / 1440) * 100}%, 100% - 30px)` }}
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
  const date = useSimulation((s) => s.date)
  // Show one pair for the selected JST day, even on a narrow screen.
  // If today's sunset has already passed at load time, offer tomorrow's pair.
  let dayStart = (Date.parse(date + 'T00:00:00+09:00') - startMs) / HOUR
  let events = daylightHours(date, origin)
  if (events.sunset !== null && dayStart + events.sunset / 60 < 0) {
    dayStart += 24
    events = daylightHours(japanTime(startMs + dayStart * HOUR).date, origin)
  }
  if (events.sunrise !== null && dayStart + events.sunrise / 60 > LAST_HOUR) return null
  return (
    <>
      <span>{jstStamp(startMs + dayStart * HOUR).slice(0, 5)}</span>
      <SolarMarker dawn at={events.sunrise} dayStart={dayStart} />
      <SolarMarker at={events.sunset} dayStart={dayStart} />
    </>
  )
})

const ForecastDays = memo(function ForecastDays({ startMs }: { startMs: number }) {
  // Align the separators with midnight in Japan. The first and last days
  // may be shorter than 24 hours, even when the forecast spans a full week.
  const days = []
  for (let hour = -japanTime(startMs).minutes / 60; hour < LAST_HOUR; hour += 24) {
    const date = japanTime(startMs + hour * HOUR).date
    const width = Math.min(hour + 24, LAST_HOUR) - Math.max(hour, 0)
    days.push(
      <div key={date} style={{ flex: width }}>
        <span>
          <span className="month">{date.slice(5, 7)}/</span>
          {date.slice(-2)}
          <span className="weekday">({'日月火水木金土'[new Date(date).getUTCDay()]})</span>
        </span>
      </div>,
    )
  }
  return (
    <div className="forecast-days" aria-hidden="true">
      {days}
    </div>
  )
})

const ForecastTrack = memo(function ForecastTrack({
  startMs,
  series,
}: {
  startMs: number
  series: ForecastRegion | null
}) {
  const last = series ? lastValidHour(series) : -1
  return (
    <>
      <ForecastDays startMs={startMs} />
      {series && (
        <>
          <div className="forecast-events flex items-center">
            <SolarEvents startMs={startMs} />
            <span className="ml-auto">
              <ForecastLimit series={series} suffix="まで" />
            </span>
          </div>
          <Trends series={series} />
          {last < LAST_HOUR && (
            <div
              className="forecast-gap"
              style={{ left: `${(Math.max(last, 0) / LAST_HOUR) * 100}%` }}
              aria-hidden="true"
            />
          )}
        </>
      )}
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
  const last = series ? lastValidHour(series) : -1
  const position = `${(value / max) * 100}%`
  const label = mock ? jstTime(minutes) : jstStamp(startMs + Math.round(index * HOUR))
  const Icon = playing ? Pause : Play
  function togglePlay() {
    if (!mock && !playing && index === last) useSimulation.getState().selectHour(0, true)
    else useSimulation.setState({ playing: !playing })
  }
  const play = (
    <button
      type="button"
      className="play-control grid place-items-center"
      onClick={togglePlay}
      disabled={!mock && (!field || last <= 0)}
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
            <TimeJump startMs={startMs} series={series} />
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
          <ForecastTrack series={series} startMs={startMs} />
        )}
        <div className="rail" aria-hidden="true">
          <div style={{ width: position }} />
        </div>
        <input
          type="range"
          aria-label={mock ? 'シミュレーション時刻' : '予報対象時刻'}
          aria-description={
            mock
              ? undefined
              : '矢印キーで1時間、Shiftと矢印キーで1分、PageUpで翌日、PageDownで前日へ移動'
          }
          aria-valuetext={`${label} JST`}
          min={0}
          step={mock ? 1 : 'any'}
          max={max}
          value={value}
          disabled={!mock && !series}
          onKeyDown={(event) => {
            if (mock) return
            if (event.key === 'PageUp' || event.key === 'PageDown') {
              event.preventDefault()
              useSimulation.getState().selectHour(index + (event.key === 'PageUp' ? 24 : -24))
              return
            }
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
        {mock && (
          <div className="time-ticks absolute inset-x-0 bottom-0" aria-hidden="true">
            {[0, 6, 12, 18, 24].map((hour) => (
              <span key={hour} style={{ left: `${(100 * hour) / 24}%` }}>
                {jstTime(hour * 60)}
              </span>
            ))}
          </div>
        )}
      </div>
    </div>
  )
}
