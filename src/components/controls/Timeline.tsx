import { Pause, Play, Sunrise, Sunset } from 'lucide-react'
import { useSimulation } from '../../stores/simulation'
import { jstTime } from '../clock'

function SolarMarker({ at, dawn }: { at: number | null; dawn?: boolean }) {
  if (at === null || !Number.isFinite(at)) return null
  const Icon = dawn ? Sunrise : Sunset
  const label = `${dawn ? '日の出' : '日の入り'} ${jstTime(at)} に移動`
  return (
    <button
      type="button"
      className="solar-marker flex items-center gap-1"
      style={{ left: `${at / 14.4}%` }}
      aria-label={label}
      title={label}
      onClick={() => useSimulation.getState().setMinutes(at)}
    >
      <Icon size={15} />
      <span>{jstTime(at)}</span>
    </button>
  )
}

export function Timeline() {
  const playing = useSimulation((s) => s.playing)
  const minutes = useSimulation((s) => s.minutes)
  const sunrise = useSimulation((s) => s.sunrise)
  const sunset = useSimulation((s) => s.sunset)
  const action = playing ? '一時停止' : '時刻を再生'
  const position = `${(minutes / 1439) * 100}%`
  const Icon = playing ? Pause : Play
  return (
    <div className="timeline flex items-center">
      <button
        type="button"
        className="play-control grid place-items-center"
        onClick={() => useSimulation.setState({ playing: !playing })}
        aria-label={action}
        title={action}
      >
        <Icon size={17} className={playing ? '' : 'ml-0.5'} fill="currentColor" />
      </button>
      <div className="time-track relative grow">
        <SolarMarker dawn at={sunrise} />
        <SolarMarker at={sunset} />
        <div className="rail" aria-hidden="true">
          <div style={{ width: position }} />
        </div>
        <input
          type="range"
          aria-label="シミュレーション時刻"
          aria-valuetext={`${jstTime(minutes)} JST`}
          min={0}
          max={1439}
          value={minutes}
          onChange={(event) => useSimulation.getState().setMinutes(event.target.valueAsNumber)}
        />
        <span className="scrub-time" style={{ left: position }} aria-hidden="true">
          {jstTime(minutes)}
        </span>
        <div className="time-ticks absolute inset-x-0 bottom-0 flex justify-between" aria-hidden="true">
          {[0, 6, 12, 18, 24].map((hour) => (
            <span key={hour}>{jstTime(hour * 60)}</span>
          ))}
        </div>
      </div>
    </div>
  )
}
