import { useSimulation } from '../../stores/simulation'
import { HOUR, japanTime, models, resolution } from '../../stores/forecast'
import { modelPressureLevels } from '../../weather/openMeteo'
import { jstStamp, jstTime } from '../clock'

const meters = (value: number) => Math.round(value).toLocaleString('ja-JP')
const decimal = (n: number | null) => (n === null ? '—' : n.toFixed(1))

export function ForecastDetails() {
  const { series, index, layer, model, profile, sample } = useSimulation((s) => s.forecast)
  const interpolated = !Number.isInteger(index)
  const end = series && Date.parse(series.hours[Math.ceil(index)].validAt)
  return (
    <div className="forecast-details">
      <h3>{models[model]} · 槍ヶ岳</h3>
      <p>気圧面 {resolution[model]}</p>
      {sample && series && end !== null && (
        <>
          <p>
            {interpolated ? '時刻補間' : '予報'} {jstStamp(Date.parse(sample.validAt))} · 取得{' '}
            {jstStamp(series.fetchedAt)} JST
          </p>
          <h4>雲の範囲（海抜・推定）</h4>
          {profile && layer ? (
            <>
              {profile.layers.length === 0 ? (
                <strong>対象の気圧面に雲なし</strong>
              ) : (
                <ol className="decks">
                  {profile.layers.toReversed().map((deck) => (
                    <li key={deck.pressureHPa}>
                      <strong>
                        {meters(deck.base)}〜{meters(deck.top)} m
                      </strong>
                      <span>
                        {Math.round(deck.coverage)}% · {deck.windSpeed.toFixed(1)} m/s
                      </span>
                    </li>
                  ))}
                </ol>
              )}
              <p>
                {profile.layers.length
                  ? '各層で山頂に最も近い気圧面の雲量と風速を表示'
                  : '山頂に最も近い気圧面の雲量と風速を左上に表示'}
              </p>
            </>
          ) : (
            <p>データ不足のため描画できません。</p>
          )}
          <h4>
            降水・降雪（{jstStamp(end - HOUR)}〜{jstTime(japanTime(end).minutes || 1440)} の合計）
          </h4>
          <div>
            降水 {sample.precipitationMm ?? '—'} mm · 降雪 {sample.snowfallCm ?? '—'} cm
          </div>
          <details>
            <summary>気圧面ごとの予報値</summary>
            <p>
              {interpolated
                ? `${jstStamp(end - HOUR)} と ${jstStamp(end)} の補間値`
                : 'Open-Meteo の毎時値'}
            </p>
            <table aria-label="気圧面ごとの予報値">
              <thead>
                <tr>
                  <th>hPa</th>
                  <th>
                    海抜
                    <br />m
                  </th>
                  <th>
                    雲量
                    <br />%
                  </th>
                  <th>
                    湿度
                    <br />%
                  </th>
                  <th>
                    風向
                    <br />°
                  </th>
                  <th>
                    風速
                    <br />
                    m/s
                  </th>
                  <th>
                    気温
                    <br />
                    °C
                  </th>
                </tr>
              </thead>
              <tbody>
                {sample.levels.map((l) => (
                  <tr
                    key={l.pressureHPa}
                    className={layer?.pressureHPa === l.pressureHPa ? 'representative' : undefined}
                  >
                    <th>{l.pressureHPa}</th>
                    <td>{l.geopotentialHeightM === null ? '—' : meters(l.geopotentialHeightM)}</td>
                    <td>{l.cloudCoverPct === null ? '—' : Math.round(l.cloudCoverPct)}</td>
                    <td>{l.relativeHumidityPct === null ? '—' : Math.round(l.relativeHumidityPct)}</td>
                    <td>
                      {l.windFromDeg === null || l.windSpeedMs === 0
                        ? '—'
                        : Math.round(l.windFromDeg) % 360}
                    </td>
                    <td>{decimal(l.windSpeedMs)}</td>
                    <td>{decimal(l.temperatureC)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
            <p>— は未取得、または無風時の風向</p>
            <p>地表の短波放射（1時間平均） {sample.shortwaveWm2 ?? '—'} W/m²</p>
          </details>
        </>
      )}
      <p>
        対象は {modelPressureLevels(model).join('・')}{' '}
        hPa。気圧面の間と毎時値の間を補間し、槍ヶ岳1地点の予報から周辺の空を推定します。実際の雲の位置や視界を示すものではありません。
      </p>
    </div>
  )
}
