import type { Mountain } from './index'
import release from './release.json'

let mountains: Mountain[] | undefined

function isMountain(value: unknown): value is Mountain {
  if (!value || typeof value !== 'object') return false
  const p = value as Partial<Mountain>
  return (
    [p.id, p.name, p.reading, p.romaji, p.prefectures, p.aliases, p.region].every(
      (s) => typeof s === 'string',
    ) &&
    typeof p.representative === 'boolean' &&
    Number.isFinite(p.lat) &&
    Number.isFinite(p.lon) &&
    Number.isFinite(p.elevation)
  )
}

export async function loadMountains(signal: AbortSignal): Promise<Mountain[]> {
  if (mountains) return mountains
  const response = await fetch(
    import.meta.env.BASE_URL + 'mountainset-jp/' + release.version + '.json',
    { signal },
  )
  if (!response.ok) throw Error('全国の山データを取得できません')
  const data: unknown = await response.json()
  signal.throwIfAborted()
  if (!Array.isArray(data) || data.length !== release.counts.points || !data.every(isMountain))
    throw Error('全国の山データを確認できません')
  mountains = data
  return mountains
}
