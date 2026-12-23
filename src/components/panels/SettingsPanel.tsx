import { CodeXml } from 'lucide-react'
import { useSimulation } from '../../stores/simulation'
import { jstTime } from '../clock'
import { ForecastDetails } from './ForecastDetails'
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
              Peaklapse は{' '}
              <a href="https://open-meteo.com/" target="_blank" rel="noreferrer">
                Open-Meteo
              </a>{' '}
              の数値予報データ（気象庁 MSM・NOAA GFS・ECMWF IFS、
              <a href="https://creativecommons.org/licenses/by/4.0/" target="_blank" rel="noreferrer">
                CC BY 4.0
              </a>
              ）を位置・高度・時刻に応じて補間しています。気圧面の雲量は、JMA MSM・ECMWF IFS
              では相対湿度からの推定値、GFS ではモデルの予報値です。
            </p>
            <p>
              1時間ごとの予報には元のモデルから補間された値もあります。毎時値の間は風を東西・南北成分に分けて補間します。雲量20%以上が連続する範囲を1層とし、全て20%未満なら最大雲量を基準にします。
            </p>
            <p>
              地点ごとの数値や雲の高さには大きな誤差が生じることがあります。雲の切れ間、湿度に応じた霞み、降水量・降雪量に応じた雨や雪の粒は描画上の推定です。登山の可否をこの表示だけで判断しないでください。
            </p>
          </>
        )}
        <p>
          Peaklapse は{' '}
          <a
            href={import.meta.env.BASE_URL + 'mountainset-jp/LICENSE.txt'}
            target="_blank"
            rel="noreferrer"
          >
            MountainSet JP・Powdercrawl
          </a>
          （CC BY 4.0）の山名・位置・標高を加工しています。代表点の標高はその場所の地表の推定値です。
        </p>
        <p>
          地形は
          <a href="https://maps.gsi.go.jp/development/ichiran.html" target="_blank" rel="noreferrer">
            国土地理院の地理院タイル
          </a>
          （標高・全国最新写真・全国ランドサットモザイク画像）を Peaklapse
          が加工して作成しました。写真には撮影時の残雪や影が残ります。
        </p>
        <p>
          データソース：Landsat8画像（GSI,TSIC,GEO Grid/AIST）, Landsat8画像（courtesy of the U.S.
          Geological Survey）, 海底地形（GEBCO）
        </p>
        <a href={import.meta.env.BASE_URL + 'THIRD_PARTY_NOTICES.txt'} target="_blank" rel="noreferrer">
          データの出典・利用条件とライブラリのライセンス
        </a>
      </details>
    </section>
  )
}
