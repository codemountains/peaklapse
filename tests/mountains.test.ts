import { afterEach, expect, it, vi } from 'vitest'
import { areas, type Mountain } from '../src/utils/geo'
import {
  indexMountains,
  loadFavorites,
  localMountains,
  saveFavorites,
  searchMountains,
  type MountainFilter,
} from '../src/utils/mountains'

const fuji = areas[1].peaks[0]
const homonym: Mountain = {
  ...fuji,
  id: 'another-mountain',
  prefectures: '栃木県',
  region: '',
  representative: true,
}
const catalog = indexMountains([homonym, fuji])
const search = (query: string, filter: MountainFilter = 'all', favorites = new Set<string>()) =>
  searchMountains(catalog, query, filter, favorites)

afterEach(() => {
  vi.unstubAllGlobals()
})

it('各山域の主峰を先頭に置き、全国検索との重複を地点IDで取り除く', () => {
  expect(
    search('　 ')
      .slice(0, areas.length)
      .map(({ mountain }) => mountain),
  ).toEqual(areas.map((area) => area.peaks[0]))
  expect(new Set(catalog.map(({ mountain }) => mountain.id)).size).toBe(localMountains.length + 1)
  expect(search('', 'supported')).toEqual(localMountains)
})

it.each([
  ['槍ケ岳', '槍ヶ岳'],
  ['槍が岳', '槍ヶ岳'],
  ['ｵｸﾎﾀｶ', '奥穂高岳'],
  ['やりが', '槍ヶ岳'],
  ['ＹＡＲＩ ga-take', '槍ヶ岳'],
  ['Chōgatake', '蝶ヶ岳'],
  ['Jounendake', '常念岳'],
  ['剣ヶ峯', '富士山'],
  ['けんがみね', '富士山'],
])('「%s」で表記ゆれ・別名を吸収して%sを見つける', (query, name) => {
  expect(search(query)[0].mountain.name).toBe(name)
})

it('3D対応の地点を優先し、同名の山も県名・お気に入りで区別できる', () => {
  const [supported, other] = search('富士山')
  expect(supported.location?.peak).toBe(fuji)
  expect(other.mountain).toBe(homonym)
  expect(other.location).toBeUndefined()
  expect(search('栃木　富士山')).toEqual([other])
  expect(search('富士山', 'favorites', new Set([homonym.id]))).toEqual([other])
  expect(search('富士山', 'supported')).toEqual([supported])
})

it('山域で絞り込み、全国データを読み込めない場合も対応地域を検索できる', () => {
  expect(search('北あるぷす')[0].location?.area).toBe(areas[0])
  expect(searchMountains(localMountains, '富士山', 'all', new Set())[0].location?.peak).toBe(fuji)
  expect(search('エベレスト')).toEqual([])
})

it('お気に入りを重複なく保存し、未取得の地点はリストに表示しない', () => {
  const store = new Map<string, string>()
  vi.stubGlobal('localStorage', { getItem: store.get.bind(store), setItem: store.set.bind(store) })
  const ids = new Set([fuji.id, homonym.id, 'unknown'])
  expect(saveFavorites(ids)).toBe(true)
  expect(loadFavorites()).toEqual(ids)
  expect(search('', 'favorites', loadFavorites())).toHaveLength(2)
  expect(saveFavorites(new Set())).toBe(true)
  expect(loadFavorites().size).toBe(0)
})

it('保存値が壊れている場合やストレージが使えない場合も検索を続けられる', () => {
  vi.stubGlobal('localStorage', { getItem: () => '{' })
  expect(loadFavorites().size).toBe(0)
  vi.stubGlobal('localStorage', undefined)
  expect(loadFavorites().size).toBe(0)
  expect(saveFavorites(new Set([fuji.id]))).toBe(false)
  expect(search('槍ヶ岳')[0].mountain.name).toBe('槍ヶ岳')
})
