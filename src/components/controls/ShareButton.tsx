import { Check, Link2 } from 'lucide-react'
import { useEffect, useRef, useState } from 'react'
import { createShareUrl } from '../../stores/share'
import { useSimulation } from '../../stores/simulation'

export function ShareButton() {
  const dialog = useRef<HTMLDialogElement>(null)
  const link = useRef<HTMLInputElement>(null)
  const [copied, setCopied] = useState(false)
  useEffect(() => {
    if (!copied) return
    const id = window.setTimeout(() => setCopied(false), 2500)
    return () => window.clearTimeout(id)
  }, [copied])
  async function copy() {
    useSimulation.setState({ playing: false })
    const url = createShareUrl(location.href, useSimulation.getState())
    history.replaceState(history.state, '', url)
    try {
      await navigator.clipboard.writeText(url)
      setCopied(true)
    } catch {
      // Older devices and non-secure origins can still share the exact URL.
      if (link.current && dialog.current) {
        link.current.value = url
        dialog.current.showModal()
        link.current.select()
      }
    }
  }
  return (
    <>
      <button
        type="button"
        title="共有リンクをコピー"
        aria-label="共有リンクをコピー"
        onClick={() => void copy()}
      >
        {copied ? <Check size={18} /> : <Link2 size={18} />}
      </button>
      {copied && (
        <span role="status" className="copy-message">
          リンクをコピーしました
        </span>
      )}
      <dialog
        ref={dialog}
        className="share-dialog"
        aria-label="共有リンク"
        onKeyDown={(event) => {
          if (event.key === 'Escape') event.stopPropagation()
        }}
      >
        <form method="dialog">
          <label>
            共有リンクをコピーしてください
            <input aria-label="共有リンク" ref={link} readOnly onFocus={(e) => e.target.select()} />
          </label>
          <button type="submit">閉じる</button>
        </form>
      </dialog>
    </>
  )
}
