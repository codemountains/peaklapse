import { useEffect, useMemo, useRef, useState } from 'react'
import { Check, ChevronUp, ChevronDown, MapPin, RefreshCw } from 'lucide-react'
import { useSimulation } from '../../stores/simulation'
import { forecastFrame, HOUR, modelIds, models } from '../../stores/forecast'
import { worldToGeo } from '../../utils/geo'
import { pointWeather, type PointWeather } from '../../weather/point'
import { pointParameter, type SelectedPoint } from '../../stores/share'
import type { ForecastModel, ForecastRegion } from '../../weather/openMeteo'
import type { WeatherField } from '../../weather/spatial'
import { jstStamp } from '../clock'
import { ForecastLimit } from '../ForecastLimit'
import { Close } from './Fields'
import './comparison.css'

const number = (value: number | null, digits = 1) => (value === null ? '—' : value.toFixed(digits))
const directions = ['北', '北東', '東', '南東', '南', '南西', '西', '北西']
const readings: [string, string, (data: PointWeather) => string][] = [
  ['気温', '°C', (d) => number(d.temperatureC)],
  ['風速', 'm/s', (d) => number(d.windSpeedMs)],
  [
    '風向',
    '',
    (d) =>
      d.windFromDeg === null
        ? d.windSpeedMs === 0
          ? '静穏'
          : '—'
        : directions[Math.round(d.windFromDeg / 45) % 8],
  ],
  ['雲量', '%', (d) => number(d.cloudCoverPct, 0)],
  ['降水', 'mm', (d) => number(d.precipitationMm)],
  ['降雪', 'cm', (d) => number(d.snowfallCm)],
]

function pointStatus(series: ForecastRegion, field: WeatherField | null, point: SelectedPoint) {
  if (!field) return '欠損'
  if (series.missing > 0 || field.count < series.cells.length) return '一部欠損'
  if (point.x < field.west || point.x > field.east || point.z < field.north || point.z > field.south)
    return '端の格子'
  return null
}

function useColumns() {
  const forecast = useSimulation((s) => s.forecast)
  const sources = useSimulation((s) => s.sources)
  const point = useSimulation((s) => s.point)
  return useMemo(
    () =>
      modelIds.map((model) => {
        const active = model === forecast.model
        const source = sources[model]
        const series = active ? forecast.series : typeof source === 'object' ? source : null
        const error = active ? forecast.error : typeof source === 'string' ? source : null
        const frame = active
          ? forecast
          : series
            ? forecastFrame(model, forecast.startMs, forecast.index, series).forecast
            : null
        const field = frame?.field ?? null
        const status = frame?.outOfRange
          ? '予報範囲外'
          : series
            ? pointStatus(series, field, point)
            : error
              ? '取得失敗'
              : '取得中'
        return { model, active, status, series, error, value: pointWeather(field, point) }
      }),
    [forecast, sources, point],
  )
}

function ComparisonTable() {
  const columns = useColumns()
  const errors = new Set(columns.map(({ error }) => error).filter(Boolean))
  const nextHour = useSimulation((s) => s.forecast.startMs + HOUR)
  const select = (model: ForecastModel) => void useSimulation.getState().loadForecast(model)
  return (
    <table aria-label="地点別の予報モデル比較">
      <thead>
        <tr>
          <th scope="col">モデル</th>
          {columns.map(({ model, active }) => (
            <th key={model} scope="col" data-active={active}>
              <button
                type="button"
                aria-pressed={active}
                aria-label={models[model] + ' を3Dに表示'}
                onClick={() => {
                  if (!active) select(model)
                }}
              >
                {models[model].split(' ').map((name) => (
                  <span key={name}>{name}</span>
                ))}
                {active && <Check aria-hidden="true" size={12} />}
              </button>
            </th>
          ))}
        </tr>
      </thead>
      <tbody>
        {readings.map(([label, unit, format]) => (
          <tr key={label}>
            <th scope="row">
              {label} <small>{unit}</small>
            </th>
            {columns.map(({ model, active, value }) => (
              <td key={model} data-active={active}>
                {format(value)}
              </td>
            ))}
          </tr>
        ))}
      </tbody>
      <tfoot>
        <tr>
          <th scope="row">取得 JST</th>
          {columns.map(({ model, active, status, series, error }) => (
            <td key={model} data-active={active}>
              {series && (
                <time
                  dateTime={new Date(series.fetchedAt).toISOString()}
                  title={jstStamp(series.fetchedAt)}
                >
                  {jstStamp(series.fetchedAt).slice(-5)}
                </time>
              )}
              {status && <strong title={error ?? undefined}>{status}</strong>}
            </td>
          ))}
        </tr>
        <tr className="forecast-ends">
          <th scope="row">最終 JST</th>
          {columns.map(({ model, active, series }) => (
            <td key={model} data-active={active}>
              {series ? <ForecastLimit series={series} /> : '—'}
            </td>
          ))}
        </tr>
        <tr>
          <td colSpan={columns.length + 1}>
            次回切り替え <time dateTime={new Date(nextHour).toISOString()}>{jstStamp(nextHour)}</time>{' '}
            JST
          </td>
        </tr>
        {[...errors].map((error) => (
          <tr key={error}>
            <td colSpan={columns.length + 1}>{error}</td>
          </tr>
        ))}
      </tfoot>
    </table>
  )
}

function Summit() {
  const summit = useSimulation((s) => s.area.peaks[0])
  const { field, model } = useSimulation((s) => s.forecast)
  const value = pointWeather(field, summit)
  return (
    <div className="summit-reading">
      <h3>
        {summit.name}山頂 {summit.elevation.toLocaleString('ja-JP')} m <span>{models[model]}</span>
      </h3>
      <div>
        気温 {number(value.temperatureC)} °C 風速 {number(value.windSpeedMs)} m/s 降水{' '}
        {number(value.precipitationMm)} mm
      </div>
    </div>
  )
}

export function ComparisonPanel({ close }: { close: () => void }) {
  const [compact, setCompact] = useState(false)
  const area = useSimulation((s) => s.area)
  const peaks = area.peaks
  const options = useMemo(
    () =>
      peaks.map((p) => ({
        peak: p,
        value: pointParameter(area, p),
      })),
    [area, peaks],
  )
  const point = useSimulation((s) => s.point)
  const { model, index, startMs } = useSimulation((s) => s.forecast)
  const selector = useRef<HTMLSelectElement>(null)
  useEffect(() => {
    selector.current?.focus({ preventScroll: true })
  }, [])
  const { lat, lon } = worldToGeo(point.x, point.elevation, point.z, peaks[0])
  const target = jstStamp(startMs + Math.round(index * HOUR))
  const end = startMs + Math.ceil(index) * HOUR
  return (
    <section
      id="comparison"
      className={`glass popup settings-panel comparison${compact ? ' compact' : ''}`}
      aria-label="地点・モデル比較"
    >
      <div className="panel-title flex items-center justify-between">
        <h2>{compact ? `${point.name} ${target.slice(-5)}` : '地点・モデル比較'}</h2>
        <button
          className="update-models flex items-center"
          type="button"
          aria-label="全モデルを再確認"
          onClick={() => void useSimulation.getState().loadForecast(model, true)}
        >
          <RefreshCw size={14} />
          再確認
        </button>
        <button
          type="button"
          className="close grid place-items-center"
          aria-expanded={!compact}
          aria-label={compact ? '比較表を展開' : '比較表を折りたたむ'}
          title={compact ? '比較表を展開' : '比較表を折りたたむ'}
          onClick={() => setCompact(!compact)}
        >
          {compact ? <ChevronDown size={18} /> : <ChevronUp size={18} />}
        </button>
        <Close onClose={close} />
      </div>
      <div className="point-control flex items-center">
        <select
          ref={selector}
          value={point.id ? pointParameter(area, point) : point.name}
          aria-label="予報地点"
          onChange={(e) => {
            const peak = options.find((p) => p.value === e.target.value)?.peak
            if (peak) useSimulation.getState().setPoint(peak)
          }}
        >
          {!point.id && (
            <option value={point.name}>
              {point.name} {point.elevation.toLocaleString('ja-JP')} m
            </option>
          )}
          {options.map(({ peak: p, value }) => (
            <option key={p.id} value={value}>
              {p.name} {p.elevation.toLocaleString('ja-JP')} m{p.representative && '（代表点）'}
            </option>
          ))}
        </select>
        <button
          type="button"
          className="flex items-center"
          onClick={() => useSimulation.setState({ picking: true, playing: false, notice: '' })}
        >
          <MapPin size={15} />
          地形から選ぶ
        </button>
      </div>
      <div className="point-info flex items-center justify-between">
        <span>
          {lat.toFixed(4)}°N {lon.toFixed(4)}°E
        </span>
        <b>{target} JST</b>
      </div>
      <ComparisonTable />
      {point.id !== peaks[0].id && <Summit />}
      <div className="comparison-help">
        <p>モデル名を押すと3D表示が切り替わります。</p>
        {point.representative && <p>代表点の標高は地表の推定値です。</p>}
        <p>気温・風・雲量は指定標高での推定値です。</p>
        <p>
          降水・降雪は {jstStamp(end - HOUR)}〜{jstStamp(end).slice(-5)} の地上での合計です。
        </p>
        <p>— は欠損または推定範囲外です。</p>
      </div>
    </section>
  )
}
