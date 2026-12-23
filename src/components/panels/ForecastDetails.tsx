import { useSimulation } from '../../stores/simulation'
import { HOUR, japanTime, models, resolution } from '../../stores/forecast'
import { modelPressureLevels } from '../../weather/openMeteo'
import { jstStamp, jstTime } from '../clock'
import { ForecastLimit } from '../ForecastLimit'

const meters = (value: number) => Math.round(value).toLocaleString('ja-JP')
const decimal = (n: number | null) => (n === null ? '—' : n.toFixed(1))

export function ForecastDetails() {
  const summit = useSimulation((s) => s.area.peaks[0])
  const { series, startMs, index, layer, model, profile, sample, field, cells, outOfRange } =
    useSimulation((s) => s.forecast)
  const interpolated = !Number.isInteger(index)
  const end = startMs + Math.ceil(index) * HOUR
  return (
    <div className="forecast-details">
      <h3>
        {models[model]} · {summit.name}の最寄り格子
      </h3>
      <p>気圧面 {resolution[model]}</p>
      {series && outOfRange && (
        <p>
          予報範囲外 · <ForecastLimit series={series} suffix=" JST まで" />
        </p>
      )}
      {sample && series && (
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
            <p>
              {field
                ? '最寄り格子が欠損しているため周辺から推定します。'
                : 'データ不足のため描画できません。'}
            </p>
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
      {series && !outOfRange && (
        <h4>
          山域の予報 · {series.requested}地点を要求、重複を除く{cells.length}格子中{field?.count ?? 0}
          格子が有効
        </h4>
      )}
      <p>
        {modelPressureLevels(model).join('・')} hPa の予報を格子間・高度間・時刻間で補間します。
        地上の値は格子の平均標高に対応します。雲の形や位置、視界は推定です。
      </p>
    </div>
  )
}
