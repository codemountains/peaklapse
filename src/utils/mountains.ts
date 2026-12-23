import { areas, type Mountain, type MountainArea, type Peak } from './geo'

const storageKey = 'peaklapse.favorites'

function normalize(text: string) {
  return text
    .normalize('NFKC')
    .toLowerCase()
    .replace(/[\s.・-]/g, '')
    .replace(/[ァ-ヴ]/g, (kana) => String.fromCharCode(kana.charCodeAt(0) - 0x60))
    .replace(/ヶ|け(?=岳)/g, 'が')
    .replace(/ō|ou|oo/g, 'o')
}

interface Location {
  area: MountainArea
  peak: Peak
}

// Normalize each name once, including alternate spellings separated by "|".
function indexEntry(mountain: Mountain, location?: Location) {
  const { name, reading, romaji, aliases, prefectures, region } = mountain
  const names = '|' + normalize([name, reading, romaji, aliases].join('|')) + '|'
  const text = names + normalize([prefectures, region, location?.area.name].join('|'))
  return { mountain, location, names, text }
}

export type MountainResult = ReturnType<typeof indexEntry>

// Interleave areas by rank so all the main summits are visible on page one.
export const localMountains = areas
  .flatMap((area) => area.peaks.map((peak, rank) => ({ area, peak, rank })))
  .sort((a, b) => a.rank - b.rank)
  .map(({ area, peak }) => indexEntry(peak, { area, peak }))

export function indexMountains(nationwide: Mountain[]) {
  const available = new Set(localMountains.map((item) => item.mountain.id))
  return localMountains.concat(nationwide.filter((m) => !available.has(m.id)).map((m) => indexEntry(m)))
}

export type MountainFilter = 'all' | 'supported' | 'favorites'

export function searchMountains(
  catalog: MountainResult[],
  query: string,
  filter: MountainFilter,
  favorites: Set<string>,
) {
  const terms = query.trim().split(/\s+/).map(normalize).filter(Boolean)
  const eligible = filter === 'supported' ? localMountains : catalog
  let matches = eligible.filter(
    ({ mountain, text }) =>
      (filter !== 'favorites' || favorites.has(mountain.id)) &&
      terms.every((term) => text.includes(term)),
  )
  if (!terms.length) return matches

  // 富士山 is also part of the local area's name. Avoid returning unrelated
  // mountains from the same area when the user has entered a complete name.
  const name = terms.join('')
  const exact = '|' + name + '|'
  if (matches.some((m) => m.names.includes(exact)))
    matches = matches.filter((m) => m.names.includes(name))
  function rank({ location, names }: MountainResult) {
    return (location ? 0 : 3) + (names.includes(exact) ? 0 : names.includes(name) ? 1 : 2)
  }
  return matches.sort((a, b) => rank(a) - rank(b))
}

export function loadFavorites(): Set<string> {
  try {
    const ids: unknown = JSON.parse(localStorage.getItem(storageKey) ?? '[]')
    if (Array.isArray(ids)) return new Set(ids.filter((id) => typeof id === 'string' && id.length))
  } catch {
    // Storage access can be denied, or an earlier value might be corrupt.
  }
  return new Set()
}

export function saveFavorites(ids: Set<string>) {
  try {
    localStorage.setItem(storageKey, JSON.stringify([...ids]))
    return true
  } catch {
    return false
  }
}
