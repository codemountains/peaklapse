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
import { models } from '../../stores/forecast'
import type { ForecastModel } from '../../weather/openMeteo'
import { preset, type WeatherId } from '../../weather'

const weatherOptions = {
  clear: { label: '快晴', icon: Sun },
  sea: { label: '雲海', icon: CloudFog },
  scattered: { label: '点在する雲', icon: CloudSun },
  fog: { label: '山霧', icon: Cloud },
  overcast: { label: '曇天', icon: Cloudy },
} satisfies Record<WeatherId, { label: string; icon: typeof Sun }>

const forecastViews = [
  ['南東上空', '槍ヶ岳を見渡す'],
  ['槍ヶ岳山頂', '穂高連峰を望む'],
  ['穂高連峰', '北の槍ヶ岳を望む'],
  ['北東上空', '槍ヶ岳と穂高連峰を望む'],
  ['槍沢', '谷から槍ヶ岳を見上げる'],
]
const mockViews = forecastViews.with(3, ['雲海の上', '雲の広がりを見渡す'])

type Selector = 'weather' | 'view'
interface Props {
  active: Selector | null
  onOpen: (selector: Selector | null) => void
}

export function Presets({ active, onOpen }: Props) {
  const weather = useSimulation((s) => s.weather)
  const mock = useSimulation((s) => s.mock)
  const views = mock ? mockViews : forecastViews
  const model = useSimulation((s) => s.forecast.model)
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
          <h2>予報モデル · Open-Meteo</h2>
          {(Object.keys(models) as ForecastModel[]).map((key) => (
            <button
              type="button"
              key={key}
              aria-pressed={model === key}
              onClick={() => select(() => void useSimulation.getState().loadForecast(key))}
            >
              <span className="grow">
                {models[key]}
                <small>
                  {key === 'jma_msm' ? '気象庁 · メソモデル' : '米国海洋大気庁 · 全球モデル'}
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
            <RefreshCw size={15} /> 最新の予報を取得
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
      {trigger('view', '視点プリセット', views[view][0], Binoculars)}
      {active === 'view' && (
        <section id="view" aria-label="視点" className="glass popup preset-list">
          <h2>視点プリセット</h2>
          {views.map(([label, detail], index) => (
            <button
              type="button"
              key={label}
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
