import { useEffect, useMemo, useRef, useState } from 'react'
import { Check, ChevronLeft, ChevronRight, Search, Star, X } from 'lucide-react'
import { useSimulation } from '../stores/simulation'
import { loadMountains } from '../utils/geo/search'
import {
  indexMountains,
  loadFavorites,
  localMountains,
  saveFavorites,
  searchMountains,
  type MountainFilter,
  type MountainResult,
} from '../utils/mountains'
import './mountains.css'

const pageSize = 30
const filters = [
  ['all', 'すべて'],
  ['supported', '3D対応'],
  ['favorites', 'お気に入り'],
] as const

function useMountainCatalog(open: boolean) {
  const [catalog, setCatalog] = useState<MountainResult[] | null>(null)
  const [failed, setFailed] = useState(false)
  useEffect(() => {
    if (!open || catalog || failed) return
    const controller = new AbortController()
    const { signal } = controller
    loadMountains(signal)
      .then((mountains) => {
        if (!signal.aborted) setCatalog(indexMountains(mountains))
      })
      .catch(() => {
        if (!signal.aborted) setFailed(true)
      })
    return () => controller.abort()
  }, [open, catalog, failed])
  return { catalog, failed, retry: () => setFailed(false) }
}

interface RowProps {
  result: MountainResult
  favorite: boolean
  onToggle: () => void
  onSelect: () => void
}

function MountainRow({ result, favorite, onToggle, onSelect }: RowProps) {
  const { mountain, location } = result
  const { name, elevation, region, prefectures, representative } = mountain
  const description = [
    prefectures,
    location?.area.name ?? region.split('|').at(-1),
    representative ? '代表点' : '山頂',
  ]
    .filter(Boolean)
    .join(' · ')
    .replaceAll('|', '・')
  const selected = useSimulation((s) => s.point.id === mountain.id)
  const action =
    (location ? name : `${name}（${prefectures.replaceAll('|', '・')} ${elevation} m）`) +
    (favorite ? 'をお気に入りから削除' : 'をお気に入りに追加')
  const info = (
    <span>
      <strong>{name}</strong>
      {selected && <Check size={16} />}
      <span className="mountain-height">{elevation.toLocaleString('ja-JP')} m</span>
      <small>{description}</small>
    </span>
  )
  return (
    <li className="flex items-center">
      {location ? (
        <button
          type="button"
          className="mountain-result"
          aria-label={name + 'を表示'}
          aria-description={`${elevation} m · ${description}`}
          aria-current={selected || undefined}
          onClick={onSelect}
        >
          {info}
        </button>
      ) : (
        <div className="mountain-result">
          {info}
          <small>3D未対応</small>
        </div>
      )}
      <button
        type="button"
        className="mountain-icon"
        title={action}
        aria-label={action}
        aria-description={description}
        aria-pressed={favorite}
        onClick={onToggle}
      >
        <Star size={18} fill={favorite ? 'currentColor' : 'none'} />
      </button>
    </li>
  )
}

export function MountainPicker({ open, onClose }: { open: boolean; onClose: () => void }) {
  const dialog = useRef<HTMLDialogElement>(null)
  const input = useRef<HTMLInputElement>(null)
  const list = useRef<HTMLUListElement>(null)
  const [favorites, setFavorites] = useState(loadFavorites)
  const [saved, setSaved] = useState(true)
  const [filter, setFilter] = useState<MountainFilter>('all')
  const [query, setQuery] = useState('')
  const [page, setPage] = useState(0)
  const { catalog, failed, retry } = useMountainCatalog(open)
  const results = useMemo(
    () => searchMountains(catalog ?? localMountains, query, filter, favorites),
    [catalog, query, filter, favorites],
  )
  useEffect(() => {
    if (open) dialog.current?.showModal()
  }, [open])
  if (!open) return null

  const lastPage = Math.max(0, Math.ceil(results.length / pageSize) - 1)
  const current = Math.min(page, lastPage)
  const offset = current * pageSize
  const visible = results.slice(offset, offset + pageSize)

  function toggle(id: string) {
    const next = new Set(favorites)
    if (next.has(id)) next.delete(id)
    else next.add(id)
    setFavorites(next)
    setSaved(saveFavorites(next))
  }

  function select({ location }: MountainResult) {
    if (!location) return
    dialog.current?.close()
    useSimulation.getState().selectMountain(location.area, location.peak)
  }

  function move(index: number) {
    setPage(index)
    list.current?.scrollTo(0, 0)
  }

  return (
    <dialog
      ref={dialog}
      className="mountain-picker glass"
      aria-label="山を検索"
      closedby="any"
      onClose={() => {
        setQuery('')
        setFilter('all')
        setPage(0)
        retry()
        onClose()
      }}
      onKeyDown={(event) => {
        if (event.key === 'Escape') event.stopPropagation()
        if (event.nativeEvent.isComposing || event.nativeEvent.keyCode === 229) return
        if (event.key === 'Escape') {
          event.preventDefault()
          dialog.current?.close()
          return
        }
        if (!visible.length) return
        if (event.target === input.current && event.key === 'Enter') {
          event.preventDefault()
          select(visible[0])
        }
        if (event.key !== 'ArrowDown' && event.key !== 'ArrowUp') return
        const buttons = Array.from(
          list.current!.querySelectorAll<HTMLButtonElement>('button.mountain-result'),
        )
        const index = buttons.findIndex((button) => button === event.target)
        if (index === -1 && event.target !== input.current) return
        event.preventDefault()
        const next = event.key === 'ArrowDown' ? index + 1 : index - 1
        if (next < 0) input.current?.focus()
        else buttons[next]?.focus()
      }}
    >
      <div className="flex items-center gap-2">
        <label className="flex items-center gap-2">
          <Search size={17} />
          <input
            ref={input}
            type="search"
            aria-label="山名・読み・山域"
            placeholder="山名・読み・山域"
            value={query}
            onChange={(e) => {
              setQuery(e.target.value)
              move(0)
            }}
          />
        </label>
        <button
          type="button"
          className="mountain-icon"
          aria-label="山の検索を閉じる"
          onClick={() => dialog.current?.close()}
        >
          <X size={19} />
        </button>
      </div>
      <div className="mountain-filters flex">
        {filters.map(([id, text]) => (
          <button
            key={id}
            type="button"
            aria-pressed={filter === id}
            onClick={() => {
              setFilter(id)
              move(0)
            }}
          >
            {text}
            {id === 'favorites' && <span aria-hidden="true">{favorites.size}</span>}
          </button>
        ))}
      </div>
      {!saved && <p role="status">端末に保存できないため、この画面でのみ有効です。</p>}
      {failed ? (
        <p role="status">
          全国の山を取得できず、3D対応の山のみ表示中です。
          <button type="button" onClick={retry}>
            再試行
          </button>
        </p>
      ) : (
        !catalog && <p role="status">全国の山を読み込み中</p>
      )}
      <ul ref={list} aria-label="検索結果">
        {visible.map((result) => (
          <MountainRow
            key={result.mountain.id}
            result={result}
            favorite={favorites.has(result.mountain.id)}
            onSelect={() => select(result)}
            onToggle={() => toggle(result.mountain.id)}
          />
        ))}
        {!results.length && (catalog || failed || filter === 'supported') && (
          <li role="status" className="mountain-empty">
            {filter === 'favorites' && !favorites.size ? (
              <>
                お気に入りはまだありません。
                <br />
                「すべて」で山の横の☆を押してください。
              </>
            ) : (
              <>
                対応する山がありません。
                <br />
                {filter === 'all'
                  ? '山名の一部や読みでお試しください。'
                  : '「すべて」でも検索できます。'}
              </>
            )}
          </li>
        )}
      </ul>
      <div className="mountain-pages flex items-center justify-center">
        <button
          type="button"
          className="mountain-icon"
          aria-label="前のページ"
          disabled={!current}
          onClick={() => move(current - 1)}
        >
          <ChevronLeft size={18} />
        </button>
        <span aria-live="polite">
          {results.length > pageSize && `${offset + 1}–${offset + visible.length} / `}
          {results.length.toLocaleString('ja-JP')} 件
        </span>
        <button
          type="button"
          className="mountain-icon"
          aria-label="次のページ"
          disabled={current === lastPage}
          onClick={() => move(current + 1)}
        >
          <ChevronRight size={18} />
        </button>
      </div>
      <a href={import.meta.env.BASE_URL + 'mountainset-jp/LICENSE.txt'} target="_blank" rel="noreferrer">
        MountainSet JP・Powdercrawl を加工
      </a>
    </dialog>
  )
}
