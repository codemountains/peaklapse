import { ArrowUp } from 'lucide-react'
import { useState } from 'react'
import { useSimulation } from '../../stores/simulation'
import { models, spacingKm } from '../../stores/forecast'
import { modelPressureLevels } from '../../weather/openMeteo'
import { jstStamp } from '../clock'
import { Close } from './Fields'

function positionKey({ lat, lon }: { lat: number; lon: number }) {
  return lat + ',' + lon
}

function position(value: number, min: number, max: number) {
  return max === min ? '50%' : `${(100 * (value - min)) / (max - min)}%`
}

export function DistributionPanel({ close }: { close: () => void }) {
  const closest = useSimulation((s) => s.area.peaks[0].name + '最寄り')
  const { model, series, index, cells, field, layer } = useSimulation((s) => s.forecast)
  const [pressure, setPressure] = useState(layer?.pressureHPa ?? 700)
  const [selection, setSelection] = useState<string>()
  if (!series || !field) return null

  const levels = modelPressureLevels(model)
  const selected = cells.find((c) => positionKey(c.sample) === selection) ?? cells[0]
  const level = selected.profile?.bands.find((b) => b.pressureHPa === pressure)
  const east = Math.max(...cells.map((c) => c.x)),
    west = Math.min(...cells.map((c) => c.x))
  const south = Math.max(...cells.map((c) => c.z)),
    north = Math.min(...cells.map((c) => c.z))
  const { lat, lon, validAt } = selected.sample
  return (
    <section id="distribution" className="glass popup settings-panel distribution" aria-label="予報分布">
      <div className="panel-title flex items-center justify-between">
        <h2>雲量と風の分布</h2>
        <Close onClose={close} />
      </div>
      <div className="distribution-info flex justify-between">
        <span>
          {models[model]} · 約{spacingKm[model]} km格子
        </span>
        <span>
          {jstStamp(Date.parse(validAt))} {Number.isInteger(index) ? 'JST' : '補間'}
        </span>
      </div>
      <div className="pressure-tabs flex" role="group" aria-label="気圧面">
        {levels.map((p) => (
          <button
            type="button"
            key={p}
            aria-pressed={p === pressure}
            aria-label={p + ' hPa'}
            onClick={() => setPressure(p)}
          >
            {p}
          </button>
        ))}
        <span>hPa</span>
      </div>
      <div className="distribution-legend flex items-center justify-between">
        <span>雲量 % · 矢印は風の進む向き</span>
        <span>北 ↑</span>
      </div>
      <div className="distribution-map" role="group" aria-label="予報格子">
        {cells.map((cell, i) => {
          const b = cell.profile?.bands.find((b) => b.pressureHPa === pressure)
          const from = b?.level.windFromDeg
          const wind = b?.level.windSpeedMs
          const label = i === 0 ? closest : `北緯${cell.sample.lat}度 東経${cell.sample.lon}度`
          const info = b
            ? `雲量${Math.round(b.cover)}%、風速${wind?.toFixed(1)} m/s${wind && from != null ? '、風向' + (Math.round(from) % 360) + '度' : ''}`
            : '欠損'
          return (
            <button
              key={positionKey(cell.sample)}
              type="button"
              aria-label={label + ' ' + info}
              title={label + ' ' + info}
              aria-pressed={cell === selected}
              onClick={() => setSelection(positionKey(cell.sample))}
              style={{
                left: position(cell.x, west, east),
                top: position(cell.z, north, south),
                backgroundColor: b ? `rgb(152 202 244 / ${0.05 + b.cover * 0.004})` : undefined,
              }}
            >
              {b ? (
                <>
                  {wind && from != null ? (
                    <ArrowUp size={17} style={{ transform: `rotate(${from + 180}deg)` }} />
                  ) : (
                    <span>·</span>
                  )}
                  {Math.round(b.cover)}%
                </>
              ) : (
                '欠損'
              )}
            </button>
          )
        })}
      </div>
      <div className="distribution-reading" aria-label="選択した予報格子">
        <div>
          {selected === cells[0] ? closest : '選択地点'} · {lat.toFixed(3)}°N {lon.toFixed(3)}°E
        </div>
        {level ? (
          <strong>
            海抜 {Math.round(level.height).toLocaleString('ja-JP')} m · 雲量 {Math.round(level.cover)}% ·{' '}
            {level.level.windSpeedMs?.toFixed(1)} m/s
          </strong>
        ) : (
          <strong>データ不足のため描画から除外</strong>
        )}
      </div>
      <p>
        {cells.length}格子中{field.count}格子を使用。
        {series.missing > 0 && `${series.missing}地点は未取得。`}
        格子間と欠損部分は周囲から、範囲外は端の値から推定します。谷や尾根ごとの天気は区別できません。
      </p>
    </section>
  )
}
