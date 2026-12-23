import {
  Binoculars,
  Check,
  ChevronDown,
  Cloud,
  CloudFog,
  CloudSun,
  Cloudy,
  Sun,
  Layers,
  RefreshCw,
} from 'lucide-react'
import { useSimulation } from '../../stores/simulation'
import { cameraOptions } from '../../engine/camera/CameraPresets'
import { modelIds, models, resolution } from '../../stores/forecast'
import { ForecastLimit } from '../ForecastLimit'
import { preset, type WeatherId } from '../../weather'

const weatherOptions = {
  clear: { label: '快晴', icon: Sun },
  sea: { label: '雲海', icon: CloudFog },
  scattered: { label: '点在する雲', icon: CloudSun },
  fog: { label: '山霧', icon: Cloud },
  overcast: { label: '曇天', icon: Cloudy },
} satisfies Record<WeatherId, { label: string; icon: typeof Sun }>

type Selector = 'weather' | 'view'
interface Props {
  active: Selector | null
  onOpen: (selector: Selector | null) => void
}

export function Presets({ active, onOpen }: Props) {
  const weather = useSimulation((s) => s.weather)
  const mock = useSimulation((s) => s.mock)
  const area = useSimulation((s) => s.area)
  const views = cameraOptions(area).map((option) =>
    mock && option.id === 'sea'
      ? { ...option, label: '雲海の上', detail: '雲の広がりを見渡す' }
      : option,
  )
  const model = useSimulation((s) => s.forecast.model)
  const sources = useSimulation((s) => s.sources)
  const view = useSimulation((s) => s.view)
  const WeatherIcon = weatherOptions[weather].icon
  const trigger = (id: Selector, name: string, value: string, Icon: typeof Sun) => (
    <button
      type="button"
      aria-label={`${name} ${value}`}
      aria-expanded={active === id}
      aria-controls={active === id ? id : undefined}
      onClick={() => onOpen(active === id ? null : id)}
      className="preset-trigger flex items-center justify-center"
    >
      <Icon size={19} />
      <span>{value}</span>
      <ChevronDown size={14} />
    </button>
  )

  function select(change: () => void) {
    change()
    document.querySelector<HTMLButtonElement>(`[aria-controls="${active}"]`)?.focus()
    onOpen(null)
  }

  return (
    <div className="presets relative flex items-center" data-popup="presets">
      {mock
        ? trigger('weather', '天候プリセット', weatherOptions[weather].label, WeatherIcon)
        : trigger('weather', '予報モデル', models[model], Layers)}
      {active === 'weather' && !mock && (
        <section id="weather" aria-label="予報モデル" className="glass popup preset-list">
          <h2>気圧面の格子・時間間隔と予報期限</h2>
          {modelIds.map((key) => (
            <button
              type="button"
              key={key}
              aria-pressed={model === key}
              onClick={() => select(() => void useSimulation.getState().loadForecast(key))}
            >
              <span className="grow">
                {models[key]}
                <small>{resolution[key]}</small>
                <small>
                  {typeof sources[key] === 'object' ? (
                    <ForecastLimit series={sources[key]} suffix=" JST まで" />
                  ) : sources[key] ? (
                    '取得失敗'
                  ) : (
                    '未取得'
                  )}
                </small>
              </span>
              {model === key && <Check size={16} />}
            </button>
          ))}
          <button
            type="button"
            className="refresh"
            onClick={() => select(() => void useSimulation.getState().loadForecast(model, true))}
          >
            <RefreshCw size={15} /> 予報を再確認
          </button>
        </section>
      )}
      {active === 'weather' && mock && (
        <section id="weather" aria-label="天候" className="glass popup preset-list">
          <h2>天候プリセット（モックデータ）</h2>
          {(Object.keys(weatherOptions) as WeatherId[]).map((key) => {
            const { label, icon: Icon } = weatherOptions[key]
            const { coverage, base, top } = preset(key)
            return (
              <button
                type="button"
                key={key}
                aria-pressed={weather === key}
                onClick={() => select(() => useSimulation.getState().setWeather(key))}
              >
                <Icon size={19} />
                <span className="grow">
                  {label}
                  <small>
                    雲量 {coverage}%
                    {coverage > 0
                      ? ` ${base.toLocaleString('ja-JP')}–${top.toLocaleString('ja-JP')} m`
                      : ''}
                  </small>
                </span>
                {weather === key && <Check size={16} />}
              </button>
            )
          })}
        </section>
      )}
      <span className="divider" />
      {trigger('view', '視点プリセット', views[view].label, Binoculars)}
      {active === 'view' && (
        <section id="view" aria-label="視点" className="glass popup preset-list">
          <h2>視点プリセット</h2>
          {views.map(({ id, label, detail }, index) => (
            <button
              type="button"
              key={id}
              aria-pressed={view === index}
              onClick={() => select(() => useSimulation.getState().setView(index))}
            >
              <span className="grow">
                {label}
                <small>{detail}</small>
              </span>
              {view === index && <Check size={16} />}
            </button>
          ))}
        </section>
      )}
    </div>
  )
}
