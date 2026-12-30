import { useEffect, useLayoutEffect, useRef, useState } from 'react'
import { createPortal } from 'react-dom'

/** Where a right-click on an Active Board Column's header opened its menu. */
export interface ColumnMenuAt {
  /** The Column's State. */
  state: string
  /** Whether a Repo shown has chosen it (`BoardColumn.chosen`). */
  chosen: boolean
  x: number
  y: number
}

const itemClass = 'hover:bg-muted focus:bg-muted flex w-full cursor-default px-3 py-0.5 text-left outline-none'

/**
 * The right-click menu on an Active Board Column's header (docs/specs/board-settings-custom-fields.md,
 * section 3): **Hide Column** on a chosen Column or **Keep Column** on an unchosen one, which write the
 * Repos' `columns` (`onToggle`), "in all Repos" when it applies to more than one; and **Board settings…**.
 */
export function ColumnMenu({
  at,
  allRepos,
  onToggle,
  onSettings,
  onClose,
}: {
  at: ColumnMenuAt
  /** Whether Hide and Keep apply to more than one Repo, as on All Repos. */
  allRepos: boolean
  onToggle: () => void
  onSettings: () => void
  onClose: () => void
}) {
  const first = useRef<HTMLButtonElement>(null)
  const box = useRef<HTMLDivElement>(null)
  const [position, setPosition] = useState({ left: at.x, top: at.y })

  // Kept inside the window, so the rightmost Column's header still gets its whole menu.
  useLayoutEffect(() => {
    const menu = box.current?.firstElementChild?.getBoundingClientRect()
    if (!menu) return
    setPosition({ left: Math.max(0, Math.min(at.x, window.innerWidth - menu.width)), top: Math.max(0, Math.min(at.y, window.innerHeight - menu.height)) })
  }, [at.x, at.y])
  useEffect(() => first.current?.focus(), [])
  useEffect(() => {
    const close = () => onClose()
    window.addEventListener('pointerdown', close)
    window.addEventListener('blur', close)
    return () => {
      window.removeEventListener('pointerdown', close)
      window.removeEventListener('blur', close)
    }
  }, [onClose])

  const toggle = at.chosen ? (allRepos ? 'Hide in all Repos' : 'Hide Column') : allRepos ? 'Keep in all Repos' : 'Keep Column'
  // In a portal: a dockview panel's ancestors would otherwise make `fixed` relative to the panel.
  return createPortal(
    <div
      ref={box}
      className="fixed z-50"
      style={position}
      onPointerDown={(event) => event.stopPropagation()}
      onKeyDown={(event) => {
        if (event.key === 'Escape') onClose()
      }}
    >
      <div role="menu" aria-label={`${at.state} Column actions`} className="bg-background min-w-40 rounded border py-1 shadow-md">
        <button ref={first} type="button" role="menuitem" className={itemClass} onClick={() => (onToggle(), onClose())}>
          {toggle}
        </button>
        <button type="button" role="menuitem" className={itemClass} onClick={() => (onSettings(), onClose())}>
          Board settings…
        </button>
      </div>
    </div>,
    document.body,
  )
}
