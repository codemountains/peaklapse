import { Cloud, Grid3X3, ChartColumn, Search, Wind } from 'lucide-react'
import { useSimulation } from '../stores/simulation'
import { models, spacingKm } from '../stores/forecast'
import { jstStamp, jstTime } from './clock'

interface Props {
  expanded: boolean
  onSearch: () => void
  onGrid: () => void
  onCompare: () => void
}

export function Heading({ expanded, onSearch, onGrid, onCompare }: Props) {
  const summit = useSimulation((s) => s.area.peaks[0])
  const ready = useSimulation((s) => s.status === 'ready')
  const comparing = useSimulation((s) => s.comparing)
  const date = useSimulation((s) => s.date)
  const minutes = useSimulation((s) => s.minutes)
  const mock = useSimulation((s) => s.mock)
  const { model, series, layer, profile, index, sample, cells, field } = useSimulation((s) => s.forecast)
  return (
    <header className="peak-heading absolute">
      <div className="flex items-center">
        <svg
          className="ridge"
          viewBox="0 0 50 30"
          fill="none"
          stroke="currentColor"
          strokeWidth="1.7"
          strokeLinejoin="round"
          strokeLinecap="round"
          aria-hidden="true"
        >
          <path d="m2 25 7-5 4-6 4 2 5-5 5-10 4 10 7 9 3-2 7 7" />
          <path d="m27 2-1 12-4 3-5 9m9-12 1 4 4 3 2 5" />
        </svg>
        <h1 aria-label={summit.name}>
          <button
            type="button"
            className="mountain-trigger flex items-center"
            aria-label="山を検索"
            title="山を検索"
            aria-haspopup="dialog"
            onClick={onSearch}
          >
            {summit.name}
            <Search size={17} />
          </button>
        </h1>
        <span className="altitude">
          {summit.elevation.toLocaleString('ja-JP')} <span>m</span>
        </span>
        <span className="demo">{mock ? '開発用モック' : models[model]}</span>
      </div>
      <time
        className="flex items-baseline"
        aria-label={mock ? undefined : '予報対象日時'}
        dateTime={`${date}T${jstTime(minutes)}:00+09:00`}
      >
        {date.replaceAll('-', '.')}
        <b>{jstTime(minutes)}</b>
        <span>JST</span>
      </time>
      {!mock && series && sample && (
        <div className="forecast-summary">
          {layer && (
            <div className="flex items-center">
              <span>海抜 {Math.round(layer.sampleHeightM).toLocaleString('ja-JP')} m</span>
              <Cloud size={15} aria-label="代表面の雲量" />
              <b>{Math.round(layer.coverage)}%</b>
              <Wind size={15} aria-label="代表面の風速" />
              <b>{layer.windSpeed.toFixed(1)} m/s</b>
            </div>
          )}
          {profile && sample && (
            <div className="forecast-kind">
              {profile.layers.length ? `推定雲層 ${profile.layers.length} 層` : '雲層なし'}
              {sample.precipitationMm !== null &&
                sample.precipitationMm > 0 &&
                ` · 降水 ${sample.precipitationMm} mm`}
              {sample.snowfallCm !== null && sample.snowfallCm > 0 && ` · 雪 ${sample.snowfallCm} cm`}
            </div>
          )}
          <p>
            最寄り格子{!profile ? '欠損' : Number.isInteger(index) ? 'の予報' : 'の時刻補間'} ·{' '}
            {jstStamp(series.fetchedAt)} 取得
          </p>
        </div>
      )}
      {!mock && ready && (
        <div className="forecast-actions flex items-center">
          <button
            type="button"
            id="compare-trigger"
            className="distribution-button glass flex items-center"
            onClick={onCompare}
            aria-controls={comparing ? 'comparison' : undefined}
            aria-expanded={comparing}
          >
            <ChartColumn size={15} /> 地点・モデル比較
          </button>
          {field && series && (
            <button
              className="distribution-button glass flex items-center"
              type="button"
              onClick={onGrid}
              aria-expanded={expanded}
              aria-controls={expanded ? 'distribution' : undefined}
            >
              <Grid3X3 size={14} />
              予報分布<span>約{spacingKm[model]} km格子</span>
              {(field.count < cells.length || series.missing > 0) && <em>一部欠損</em>}
            </button>
          )}
        </div>
      )}
    </header>
  )
}
