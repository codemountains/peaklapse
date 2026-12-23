import { lastValidHour } from '../stores/forecast'
import type { ForecastRegion } from '../weather/openMeteo'
import { jstStamp } from './clock'

export function ForecastLimit({ series, suffix = '' }: { series: ForecastRegion; suffix?: string }) {
  const end = series.hours[lastValidHour(series)]
  if (!end) return '予報なし'
  return (
    <time dateTime={end.validAt}>
      {jstStamp(Date.parse(end.validAt))}
      {suffix}
    </time>
  )
}
