import { CodeXml } from 'lucide-react'
import { useSimulation } from '../../stores/simulation'
import { jstStamp, jstTime } from '../clock'
import { models } from '../../stores/forecast'
import { Choice, Close, Range, Toggle } from './Fields'

function DateFields() {
  const date = useSimulation((s) => s.date)
  const minutes = useSimulation((s) => s.minutes)
  return (
    <div className="date-row grid grid-cols-[3fr_2fr] gap-2">
      <label>
        日付
        <input
          type="date"
          value={date}
          min="0001-01-01"
          max="9999-12-31"
          onChange={({ currentTarget }) => {
            if (currentTarget.value && currentTarget.validity.valid) {
              useSimulation.setState({ date: currentTarget.value, playing: false })
            }
          }}
        />
      </label>
      <label>
        時刻（JST）
        <input
          type="time"
          value={jstTime(minutes)}
          onChange={({ currentTarget }) => {
            if (currentTarget.value)
              useSimulation.getState().setMinutes(currentTarget.valueAsNumber / 60_000)
          }}
        />
      </label>
    </div>
  )
}

function WeatherFields() {
  const clouds = useSimulation((s) => s.clouds)
  const adjust = useSimulation((s) => s.adjustClouds)
  const haze = useSimulation((s) => s.haze)
  return (
    <fieldset className="setting-group">
      <legend>模擬気象</legend>
      <Range
        label="雲量"
        value={clouds.coverage}
        unit="%"
        max={100}
        change={(coverage) => adjust({ coverage })}
      />
      <Range
        label="雲底高度"
        value={clouds.base}
        unit=" m"
        max={6000}
        step={50}
        change={(base) => adjust({ base })}
      />
      <Range
        label="雲頂高度"
        value={clouds.top}
        unit=" m"
        min={100}
        max={8000}
        step={50}
        change={(top) => adjust({ top })}
      />
      <Range
        label="雲の密度"
        value={clouds.density}
        max={2}
        step={0.05}
        change={(density) => adjust({ density })}
      />
      <Range
        label="風向"
        value={clouds.windDirection}
        unit="°"
        max={360}
        change={(windDirection) => adjust({ windDirection })}
      />
      <Range
        label="風速"
        value={clouds.windSpeed}
        unit=" m/s"
        max={40}
        step={0.5}
        change={(windSpeed) => adjust({ windSpeed })}
      />
      <Range
        label="大気の霞み"
        value={haze}
        max={3}
        step={0.05}
        change={(haze) => useSimulation.setState({ haze })}
      />
    </fieldset>
  )
}

function ForecastDetails() {
  const { series, index, layer, model } = useSimulation((s) => s.forecast)
  const hour = series?.hours[index]
  const meters = (value: number) => Math.round(value).toLocaleString('ja-JP')
  return (
    <div className="forecast-details">
      <h3>{models[model]} · 槍ヶ岳</h3>
      {hour && series && (
        <>
          <p>
            予報 {jstStamp(Date.parse(hour.validAt))} · 取得 {jstStamp(series.fetchedAt)} JST
          </p>
          <h4>描画する雲の範囲（推定）</h4>
          {layer ? (
            <>
              <strong>
                {layer.coverage === 0
                  ? '対象の気圧面に雲なし'
                  : `海抜 ${meters(layer.base)}〜${meters(layer.top)} m`}
              </strong>
              <p>
                {layer.pressureHPa} hPa · 雲量 {layer.coverage}% · 風向 {Math.round(layer.windDirection)}
                ° · 風速 {layer.windSpeed.toFixed(1)} m/s
              </p>
            </>
          ) : (
            <p>データ不足のため描画できません。</p>
          )}
          <details>
            <summary>気圧面ごとの予報値</summary>
            <table aria-label="気圧面ごとの予報値">
              <thead>
                <tr>
                  <th>hPa</th>
                  <th>海抜 m</th>
                  <th>雲量 %</th>
                  <th>風向 °</th>
                  <th>風速 m/s</th>
                </tr>
              </thead>
              <tbody>
                {hour.levels.map((l) => (
                  <tr
                    key={l.pressureHPa}
                    className={layer?.pressureHPa === l.pressureHPa ? 'representative' : undefined}
                  >
                    <th>{l.pressureHPa}</th>
                    <td>{l.geopotentialHeightM === null ? '—' : meters(l.geopotentialHeightM)}</td>
                    <td>{l.cloudCoverPct ?? '—'}</td>
                    <td>{l.windFromDeg ?? '—'}</td>
                    <td>{l.windSpeedMs?.toFixed(1) ?? '—'}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </details>
        </>
      )}
      <p>
        槍ヶ岳1地点の予報から雲の層を1つ推定し、周辺にも同じ条件で描画します。雲の形や位置、山頂からの視界はイメージです。
      </p>
    </div>
  )
}

export function SettingsPanel({ close }: { close: () => void }) {
  const mock = useSimulation((s) => s.mock)
  const quality = useSimulation((s) => s.quality)
  return (
    <section
      id="settings"
      aria-label="設定"
      data-popup="settings"
      className="glass popup settings-panel"
    >
      <div className="panel-title flex items-center justify-between">
        <h2 className="grow">設定</h2>
        <button
          type="button"
          className="debug-button flex items-center gap-1"
          onClick={() => {
            close()
            useSimulation.setState({ debug: true })
          }}
        >
          <CodeXml size={15} />
          開発者モード
        </button>
        <Close onClose={close} />
      </div>
      {mock ? (
        <>
          <DateFields />
          <WeatherFields />
        </>
      ) : (
        <ForecastDetails />
      )}
      <fieldset className="setting-group">
        <legend>描画</legend>
        <Choice
          label="画質"
          selected={quality}
          choices={{ low: '低', medium: '標準', high: '高' }}
          change={(quality) => useSimulation.setState({ quality })}
        />
        <Toggle label="地形の影" field="terrainShadows" />
        <Toggle
          label={quality === 'low' ? '雲の影（低画質では無効）' : '雲の影'}
          field="cloudShadows"
          disabled={quality === 'low'}
        />
        <Toggle label="山頂ラベル" field="labels" />
      </fieldset>
      <details className="references">
        <summary>操作方法とデータ出典</summary>
        <p>
          ドラッグで移動、右ドラッグで回転・傾斜、ホイールで拡大・縮小。ダブルクリックで目的地に移動します。
        </p>
        <p>タッチ操作では、1本指で移動、2本指で拡大・縮小、回転、上下にスワイプして傾斜を変えます。</p>
        {mock ? (
          <p>天候は描画テスト用のモックデータです。実際の予報とは異なります。高度はすべて海抜です。</p>
        ) : (
          <>
            <p>
              予報データは{' '}
              <a href="https://open-meteo.com/" target="_blank" rel="noreferrer">
                Open-Meteo
              </a>
              （気象庁 MSM・NOAA GFS、
              <a href="https://creativecommons.org/licenses/by/4.0/" target="_blank" rel="noreferrer">
                CC BY 4.0
              </a>
              ）を加工。予報は1時間刻みで、元のモデルから補間された値を含みます。 気圧面の雲量は、JMA MSM
              では相対湿度からの推定値、GFS ではモデルの予報値です。
            </p>
            <p>
              雲量20%以上の気圧面のうち山頂に最も近い面を選び、隣接面の中間を雲の境界とします。すべて20%未満なら最大雲量の面を使います。登山の可否をこの表示だけで判断しないでください。
            </p>
          </>
        )}
        <p>国土地理院の標高タイルと全国最新写真（シームレス）を加工して作成。</p>
        <p>
          データソースに Landsat8画像（GSI, TSIC, GEO Grid/AIST）、Landsat8画像（courtesy of the U.S.
          Geological Survey）、海底地形（GEBCO）を含みます。
        </p>
      </details>
    </section>
  )
}
