// Repeat only the archived values for synthetic multi-day tests. Timestamps
// must remain consecutive, including where the provider has no more values.
export function extendForecast<T extends { hourly: { time: string[] } }>(
  row: T,
  hours = 168,
  startMs = Date.parse(row.hourly.time[0] + 'Z'),
  validHours = hours,
) {
  const { hourly: archived, ...location } = row
  const hourly = Object.fromEntries(
    Object.entries<readonly (number | string | null)[]>(archived).map(([key, values]) => [
      key,
      Array.from({ length: hours }, (_, i) => {
        if (key === 'time') return new Date(startMs + i * 3_600_000).toISOString().slice(0, 16)
        return i < validHours ? values[i % values.length] : null
      }),
    ]),
  ) as { [K in keyof T['hourly']]: K extends 'time' ? string[] : (number | null)[] }
  return { ...location, hourly }
}
