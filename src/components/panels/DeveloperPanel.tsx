import { useSimulation } from '../../stores/simulation'
import { Choice, Close, Toggle } from './Fields'

function format(value?: number | null, unit = '', digits = 0) {
  if (value == null || !Number.isFinite(value)) return '—'
  return value.toLocaleString('ja-JP', { maximumFractionDigits: digits }) + unit
}

function Metrics() {
  const stats = useSimulation((s) => s.stats)
  const rows = [
    ['バックエンド', stats.backend ?? '—'],
    ['FPS', format(stats.fps, '', 1)],
    ['フレーム時間', format(stats.frameMs, ' ms', 2)],
    ['CPU 時間', format(stats.cpuMs, ' ms', 2)],
    ['GPU 時間', stats.gpuMs === null ? '取得不可' : format(stats.gpuMs, ' ms', 2)],
    ['描画コール', format(stats.calls)],
    ['三角形', format(stats.triangles)],
    ['読み込み済み地形タイル', format(stats.tiles)],
    ['テクスチャ', format(stats.textures)],
    ['GPU メモリ（推定）', format(stats.memoryMB, ' MB', 1)],
    ['レイマーチ回数', format(stats.raySteps)],
    ['ライトマーチ回数', format(stats.lightSteps)],
    ['雲の描画解像度', stats.cloudResolution ?? '—'],
  ]
  return (
    <dl className="metrics">
      {rows.map(([label, value]) => (
        <div key={label} className="flex items-baseline justify-between gap-2">
          <dt>{label}</dt>
          <dd>{value}</dd>
        </div>
      ))}
    </dl>
  )
}

export function DeveloperPanel({ close }: { close: () => void }) {
  const visualization = useSimulation((s) => s.visualization)
  const mock = useSimulation((s) => s.mock)
  return (
    <section aria-label="開発者モード" className="glass popup settings-panel">
      <div className="panel-title flex items-center justify-between">
        <h2>開発者モード</h2>
        <Close onClose={close} />
      </div>
      <button
        type="button"
        className="mock-action"
        onClick={() => {
          close()
          const state = useSimulation.getState()
          if (mock) void state.loadForecast(state.forecast.model)
          else state.startMock()
        }}
      >
        {mock ? '予報に戻る' : 'モック天候を使う'}
      </button>
      <Metrics />
      <div className="setting-group">
        <Toggle label="ワイヤーフレーム" field="wireframe" />
        <Choice
          label="可視化"
          choices={{ normal: '通常', depth: '深度', density: '雲密度' }}
          selected={visualization}
          change={(visualization) => useSimulation.setState({ visualization })}
        />
      </div>
    </section>
  )
}
