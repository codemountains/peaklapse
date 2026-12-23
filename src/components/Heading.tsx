import { useSimulation } from '../stores/simulation'
import { jstTime } from './clock'

export function Heading() {
  const date = useSimulation((s) => s.date)
  const minutes = useSimulation((s) => s.minutes)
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
        <h1>槍ヶ岳</h1>
        <span className="altitude">
          3,180 <span>m</span>
        </span>
        <span className="demo" title="天候にはモックデータを使用しています">
          天候デモ
        </span>
      </div>
      <time className="flex items-baseline" dateTime={`${date}T${jstTime(minutes)}:00+09:00`}>
        {date.replaceAll('-', '.')}
        <b>{jstTime(minutes)}</b>
        <span>JST</span>
      </time>
    </header>
  )
}
