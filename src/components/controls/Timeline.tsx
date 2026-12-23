import { Pause, Play, Sunrise, Sunset } from 'lucide-react'
import { memo } from 'react'
import { useSimulation } from '../../stores/simulation'
import { HOUR, LAST_HOUR, japanTime } from '../../stores/forecast'
import { jstStamp, jstTime } from '../clock'
import { daylightHours } from '../../engine/atmosphere/SunController'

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
  const { date, minutes } = japanTime(startMs)
  const today = daylightHours(date)
  const next = daylightHours(japanTime(startMs + 24 * HOUR).date)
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
  const { index, startMs, series } = useSimulation((s) => s.forecast)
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
  return (
    <div className="timeline flex items-center">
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
      <div className="time-track relative grow">
        {mock ? (
          <>
            <SolarMarker dawn at={sunrise} />
            <SolarMarker at={sunset} />
          </>
        ) : (
          series && <SolarEvents startMs={startMs} />
        )}
        <div className="rail" aria-hidden="true">
          <div style={{ width: position }} />
        </div>
        <input
          type="range"
          aria-label={mock ? 'シミュレーション時刻' : '予報対象時刻'}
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
