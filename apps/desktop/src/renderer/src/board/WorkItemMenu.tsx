import type { DockviewApi } from 'dockview-react'
import { useEffect, useLayoutEffect, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { childrenOf, hasFamily, type CheckedWorkItem, type State, type WorkItem } from '../../../shared/workItems'
import { findItemTab } from '../shell/tabs'
import { notifyWorkItemsChanged } from '../workItems/useWorkItems'
import { announceChanges } from '../workspaceChanges'

/** Where a right-click on a Work Item opened its menu. */
export interface WorkItemMenuAt {
  item: WorkItem
  x: number
  y: number
}

const itemClass = 'hover:bg-muted focus:bg-muted flex w-full cursor-default justify-between gap-4 px-3 py-0.5 text-left outline-none'

/**
 * The Board's right-click menu on a Work Item: Open, Show family (an Epic's or
 * Feature's, with `onShowFamily`; #202), Move to ▸ (the Workspace's States),
 * Set date… (the due date) and Delete. Every change is the app's own, so it
 * tells the Board (and an open tab of the file) itself.
 */
export function WorkItemMenu({
  at,
  checked,
  states,
  blocked,
  tabArea,
  onOpen,
  onShowFamily,
  onClose,
}: {
  at: WorkItemMenuAt
  checked: readonly CheckedWorkItem[]
  /** The States to move to, in order. */
  states: readonly State[]
  /** Why it can't change State (`stateBlock`), shown in place of the States. */
  blocked: string | null
  tabArea: DockviewApi
  /** Opens the Work Item beside the Board, for keeps. */
  onOpen: (path: string, options: { preview: false }) => void
  /** Shows the Work Item's family in the Board tab (Work Item 247); offered on Epics and Features. */
  onShowFamily?: (path: string) => void
  onClose: () => void
}) {
  const { item } = at
  const [moveToOpen, setMoveToOpen] = useState(false)
  const [deleting, setDeleting] = useState(false)
  const [dating, setDating] = useState(false)
  const [problem, setProblem] = useState<string | null>(null)
  const first = useRef<HTMLButtonElement>(null)
  const box = useRef<HTMLDivElement>(null)
  const [position, setPosition] = useState({ left: at.x, top: at.y })

  // Kept inside the window, so a Work Item in the rightmost Column still gets its whole menu.
  useLayoutEffect(() => {
    const menu = box.current?.firstElementChild?.getBoundingClientRect()
    if (!menu) return
    const SUBMENU = 120
    setPosition({
      left: Math.max(0, Math.min(at.x, window.innerWidth - menu.width - SUBMENU)),
      top: Math.max(0, Math.min(at.y, window.innerHeight - menu.height)),
    })
  }, [at.x, at.y])

  useEffect(() => first.current?.focus(), [])
  useEffect(() => {
    if (deleting) return
    const close = () => onClose()
    window.addEventListener('pointerdown', close)
    window.addEventListener('blur', close)
    return () => {
      window.removeEventListener('pointerdown', close)
      window.removeEventListener('blur', close)
    }
  }, [deleting, onClose])

  /** Runs a change to the file, then has the Board and the file's open tab read it again. */
  const change = (run: () => Promise<{ status: string; problems?: string[] }>) => {
    run().then(
      (result) => {
        if (result.status === 'rejected') {
          setProblem(result.problems?.join(' ') ?? 'The change breaks the Work Item rules.')
          return
        }
        notifyWorkItemsChanged({ paths: [item.path], ...(item.uid ? { uids: [item.uid] } : {}) })
        announceChanges([item.path])
        onClose()
      },
      (error: unknown) => setProblem(error instanceof Error ? error.message : String(error)),
    )
  }
  const moveTo = (state: State) => change(() => window.desktop.workItems.setState(item.path, state))

  // In a portal: a dockview panel's ancestors would otherwise make `fixed` relative to the panel.
  if (deleting) {
    return createPortal(
      <DeleteWorkItemDialog
        item={item}
        orphans={childrenOf(checked, item)}
        onCancel={onClose}
        onDelete={async () => {
          const { orphaned } = await window.desktop.workItems.delete(item.path)
          findItemTab(tabArea, { kind: 'workItem', path: item.path })?.api.close()
          notifyWorkItemsChanged({ paths: [item.path, ...orphaned], ...(item.uid ? { uids: [item.uid] } : {}) })
          announceChanges(orphaned)
          onClose()
        }}
      />,
      document.body,
    )
  }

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
      {dating ? (
        <DueDateForm
          item={item}
          onSet={(due) => change(() => window.desktop.workItems.setDate(item.path, { due }))}
        />
      ) : (
        <div role="menu" aria-label={`#${item.id} ${item.title} actions`} className="bg-background min-w-40 rounded border py-1 shadow-md">
          <button ref={first} type="button" role="menuitem" className={itemClass} onClick={() => (onOpen(item.path, { preview: false }), onClose())}>
            Open
          </button>
          {onShowFamily && hasFamily(item.type) && (
            <button type="button" role="menuitem" className={itemClass} onClick={() => (onShowFamily(item.path), onClose())}>
              Show family
            </button>
          )}
          <div className="relative" onPointerEnter={() => setMoveToOpen(true)} onPointerLeave={() => setMoveToOpen(false)}>
            <button
              type="button"
              role="menuitem"
              aria-haspopup="menu"
              aria-expanded={moveToOpen}
              className={itemClass}
              onClick={() => setMoveToOpen(true)}
              onKeyDown={(event) => {
                if (event.key === 'ArrowRight') setMoveToOpen(true)
              }}
            >
              <span>Move to</span>
              <span aria-hidden>▸</span>
            </button>
            {moveToOpen && (
              <div role="menu" aria-label="Move to" className="bg-background absolute top-0 left-full min-w-28 rounded border py-1 shadow-md">
                {blocked && (
                  <button type="button" role="menuitem" disabled className={`${itemClass} text-muted-foreground`}>
                    {blocked}
                  </button>
                )}
                {states.map((name) => (
                  <button
                    key={name}
                    type="button"
                    role="menuitem"
                    disabled={name === item.state}
                    className={`${itemClass} disabled:text-muted-foreground`}
                    onClick={() => moveTo(name)}
                  >
                    {name}
                  </button>
                ))}
              </div>
            )}
          </div>
          <button type="button" role="menuitem" className={itemClass} onClick={() => setDating(true)}>
            Set date…
          </button>
          <button type="button" role="menuitem" className={itemClass} onClick={() => setDeleting(true)}>
            Delete
          </button>
        </div>
      )}
      {problem && (
        <p role="alert" className="bg-background text-destructive mt-1 max-w-64 rounded border px-2 py-1 text-xs shadow-md">
          {problem}
        </p>
      )}
    </div>,
    document.body,
  )
}

/** Set date…'s form: the due date, set with Set or Enter, or cleared with Clear. */
function DueDateForm({ item, onSet }: { item: WorkItem; onSet: (due: string | null) => void }) {
  const [due, setDue] = useState(item.due ?? '')
  return (
    <form
      aria-label={`Due date for #${item.id} ${item.title}`}
      className="bg-background flex items-center gap-2 rounded border p-2 shadow-md"
      onSubmit={(event) => {
        event.preventDefault()
        if (due) onSet(due)
      }}
    >
      <input
        type="date"
        aria-label="Due date"
        autoFocus
        value={due}
        onChange={(event) => setDue(event.target.value)}
        className="rounded border px-1 py-0.5"
      />
      <button type="submit" disabled={!due} className="hover:bg-muted rounded border px-2 py-0.5 disabled:opacity-50">
        Set
      </button>
      {item.due && (
        <button type="button" className="hover:bg-muted rounded border px-2 py-0.5" onClick={() => onSet(null)}>
          Clear
        </button>
      )}
    </form>
  )
}

/** Delete's confirmation, naming the children that will lose their Parent. */
function DeleteWorkItemDialog({
  item,
  orphans,
  onCancel,
  onDelete,
}: {
  item: WorkItem
  orphans: WorkItem[]
  onCancel: () => void
  onDelete: () => Promise<void>
}) {
  const [problem, setProblem] = useState<string | null>(null)
  const label = (w: WorkItem) => `#${w.id} ${w.title}`
  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/20">
      <div
        role="alertdialog"
        aria-modal="true"
        aria-labelledby="delete-work-item-title"
        className="bg-background w-96 space-y-2 rounded border p-4 shadow-lg"
        onKeyDown={(event) => {
          if (event.key === 'Escape') onCancel()
        }}
      >
        <h2 id="delete-work-item-title" className="font-semibold">
          Delete {label(item)}?
        </h2>
        <p>
          {item.uid?.startsWith('ado:')
            ? 'It’s deleted in Azure DevOps too.'
            : 'It’s removed from this machine’s Work Items and can’t be restored from the Trash or the app.'}
        </p>
        {orphans.length > 0 && (
          <p>
            {orphans.map(label).join(', ')} will lose {orphans.length === 1 ? 'its' : 'their'} Parent.
          </p>
        )}
        {problem && (
          <p role="alert" className="text-destructive">
            Couldn't delete it: {problem}
          </p>
        )}
        <div className="flex justify-end gap-2 pt-1">
          <button type="button" autoFocus className="hover:bg-muted rounded border px-3 py-0.5" onClick={onCancel}>
            Cancel
          </button>
          <button
            type="button"
            className="bg-destructive rounded px-3 py-0.5 text-white"
            onClick={() => onDelete().catch((error: unknown) => setProblem(error instanceof Error ? error.message : String(error)))}
          >
            Delete
          </button>
        </div>
      </div>
    </div>
  )
}
