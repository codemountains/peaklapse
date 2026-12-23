// Synthetic cloud fronts on a JMA MSM grid, derived from the archived Open-Meteo
// response. Keep the summit first, then read north-west to south-east by row.
import msm from './jma_msm.json' with { type: 'json' }

export const cases = { west: 11, east: 12, clear: 13, missing: 14 }

function cell(x, north, location_id) {
  const { hourly } = structuredClone(msm)
  for (const [scenario, i] of Object.entries(cases)) {
    const cloudy = scenario === 'east' ? x > 0 : x < 0
    const cover = x === 0 ? 40 : cloudy ? 100 : 0
    for (const pressure of [850, 800, 700, 600, 500]) {
      const layer = pressure + 'hPa'
      const amount = scenario === 'clear' || pressure < 700 ? 0 : cover
      hourly['cloud_cover_' + layer][i] = amount
      hourly['relative_humidity_' + layer][i] = 40 + amount * 0.6
      hourly['wind_direction_' + layer][i] = 270 + 35 * x
      hourly['wind_speed_' + layer][i] = 6 + 2 * north + (850 - pressure) / 25
      hourly['geopotential_height_' + layer][i] += north * 25
    }
    hourly.precipitation[i] = hourly.snowfall[i] = 0
  }
  if (x === -1 && north === 0) hourly.cloud_cover_700hPa[cases.missing] = null
  return {
    ...msm,
    location_id,
    latitude: Number((msm.latitude + 0.1 * north).toFixed(2)),
    longitude: msm.longitude + 0.125 * x,
    hourly,
  }
}

export const grid = [cell(0, 0, 0)]
for (let north = 2; north >= -2; north--) {
  for (let x = -2; x <= 2; x++) {
    if (x || north) grid.push(cell(x, north, grid.length))
  }
}
