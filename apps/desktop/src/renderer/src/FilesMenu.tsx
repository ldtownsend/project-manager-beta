import { Fragment, useEffect, useLayoutEffect, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { REVEAL_LABEL } from './platform'

export type FilesMenuAction = 'newFile' | 'newFolder' | 'reveal' | 'vsCode' | 'copyPath' | 'cut' | 'copy' | 'paste' | 'rename' | 'delete'

/** The entries in VS Code's order, in the groups its lines divide, with Open in VS Code (Work Item 214) after Reveal. */
const GROUPS: readonly (readonly [FilesMenuAction, string])[][] = [
  [['newFile', 'New File…'], ['newFolder', 'New Folder…'], ['reveal', REVEAL_LABEL], ['vsCode', 'Open in VS Code']],
  [['copyPath', 'Copy Path']],
  [['cut', 'Cut'], ['copy', 'Copy'], ['paste', 'Paste']],
  [['rename', 'Rename…'], ['delete', 'Delete']],
]

/** The Files tree's right-click menu (Work Item 183), on a file, a folder, a root or the empty space below. */
export function FilesMenu({
  name,
  at,
  disabled,
  onPick,
  onClose,
}: {
  /** What was right-clicked, as the tree calls it. */
  name: string
  at: { x: number; y: number }
  disabled: ReadonlySet<FilesMenuAction>
  onPick: (action: FilesMenuAction) => void
  onClose: () => void
}) {
  const box = useRef<HTMLDivElement>(null)
  const [position, setPosition] = useState({ left: at.x, top: at.y })

  // Kept inside the window, so a right-click low in the tree still gets the whole menu.
  useLayoutEffect(() => {
    const menu = box.current!.getBoundingClientRect()
    setPosition({
      left: Math.max(0, Math.min(at.x, window.innerWidth - menu.width)),
      top: Math.max(0, Math.min(at.y, window.innerHeight - menu.height)),
    })
    box.current!.querySelector('button')?.focus()
  }, [at.x, at.y])

  useEffect(() => {
    window.addEventListener('pointerdown', onClose)
    window.addEventListener('blur', onClose)
    return () => {
      window.removeEventListener('pointerdown', onClose)
      window.removeEventListener('blur', onClose)
    }
  }, [onClose])

  const step = (by: number) => {
    const entries = [...box.current!.querySelectorAll<HTMLButtonElement>('button:enabled')]
    const now = entries.indexOf(document.activeElement as HTMLButtonElement)
    entries[(now + by + entries.length) % entries.length]?.focus()
  }

  return createPortal(
    <div
      ref={box}
      role="menu"
      aria-label={`${name} actions`}
      className="bg-background fixed z-50 min-w-48 rounded border py-1 text-sm shadow-md"
      style={position}
      onPointerDown={(event) => event.stopPropagation()}
      onContextMenu={(event) => event.preventDefault()}
      onKeyDown={(event) => {
        if (event.key === 'Escape') onClose()
        else if (event.key === 'ArrowDown') step(1)
        else if (event.key === 'ArrowUp') step(-1)
        else return
        event.preventDefault()
      }}
    >
      {GROUPS.map((group, i) => (
        <Fragment key={group[0]![0]}>
          {i > 0 && <div role="separator" className="my-1 border-t" />}
          {group.map(([action, text]) => (
            <button
              key={action}
              type="button"
              role="menuitem"
              disabled={disabled.has(action)}
              className="hover:bg-muted focus:bg-muted disabled:text-muted-foreground block w-full cursor-default px-3 py-0.5 text-left outline-none disabled:bg-transparent disabled:opacity-60"
              onClick={() => {
                onClose()
                onPick(action)
              }}
            >
              {text}
            </button>
          ))}
        </Fragment>
      ))}
    </div>,
    document.body,
  )
}
