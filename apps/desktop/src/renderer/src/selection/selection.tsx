import { createContext, useContext, useEffect, useRef, useState, type MouseEvent } from 'react'
import {
  clickItem,
  EMPTY_SELECTION,
  groupState,
  inOrder,
  keepShown,
  toggle,
  toggleGroup,
  type Selection,
} from '../../../shared/selection'

/**
 * Selecting several Work Items in a view (Work Item 234), over the pure model
 * in `shared/selection`: the Active Board's cards with a group per Column, and
 * the Backlog and Archive tables' rows (Work Items 235 and 236). Nothing here
 * knows a Board; a view hands its groups of paths, in the order shown, and
 * gets back what its items, select-all boxes and `SelectionBar` need.
 */
export interface SelectionApi {
  selection: Selection
  /** The selected paths in the order shown. */
  selected: string[]
  /**
   * A click on the item at `path`: true when it changed the selection (or is
   * the second click of a double-click while selecting), so the item doesn't
   * open; false to open it as usual.
   */
  click: (path: string, event: Pick<MouseEvent, 'metaKey' | 'shiftKey' | 'detail'>) => boolean
  toggle: (path: string) => void
  toggleGroup: (group: readonly string[]) => void
  clear: () => void
}

/** The selection over `groups` (paths in the order shown); paths that stop being shown drop out of it. */
export function useSelection(groups: readonly (readonly string[])[]): SelectionApi {
  const [stored, setStored] = useState<Selection>(EMPTY_SELECTION)
  const shown = groups.flat()
  const selection = keepShown(stored, shown)
  const selecting = selection.paths.size > 0
  return {
    selection,
    selected: inOrder(selection, shown),
    click: (path, event) => {
      if (event.detail > 1) return selecting
      const outcome = clickItem(selection, path, { meta: event.metaKey, shift: event.shiftKey }, groups)
      if (outcome.kind === 'open') return false
      setStored(outcome.selection)
      return true
    },
    toggle: (path) => setStored(toggle(selection, path)),
    toggleGroup: (group) => setStored(toggleGroup(selection, group)),
    clear: () => setStored(EMPTY_SELECTION),
  }
}

const SelectionContext = createContext<SelectionApi | null>(null)

/** Hands a view's selection to its items, however deep, without passing it through every layer. */
export const SelectionProvider = SelectionContext.Provider

/** The selection of the view an item is in; null outside one. */
export function useSelectionOf(): SelectionApi | null {
  return useContext(SelectionContext)
}

/**
 * An item's checkbox: checked when it's selected, otherwise shown only while
 * the item (an element with Tailwind's `group` class) is hovered or anything
 * is selected. Its click stays its own, so it never opens the item.
 */
export function SelectBox({ path, label }: { path: string; label: string }) {
  const api = useSelectionOf()
  if (!api) return null
  const checked = api.selection.paths.has(path)
  const shown = checked || api.selection.paths.size > 0
  return (
    <input
      type="checkbox"
      aria-label={`Select ${label}`}
      data-select={path}
      checked={checked}
      className={`size-3.5 shrink-0 cursor-default ${shown ? '' : 'opacity-0 group-hover:opacity-100 focus-visible:opacity-100'}`}
      onClick={(event) => event.stopPropagation()}
      onDoubleClick={(event) => event.stopPropagation()}
      onChange={() => api.toggle(path)}
    />
  )
}

/** A group's select-all box (a Column's, a table's): tri-state when only some of it is selected. */
export function SelectAllBox({ group, label }: { group: readonly string[]; label: string }) {
  const api = useSelectionOf()
  const box = useRef<HTMLInputElement>(null)
  const state = api ? groupState(api.selection, group) : 'none'
  useEffect(() => {
    if (box.current) box.current.indeterminate = state === 'some'
  }, [state])
  if (!api) return null
  return (
    <input
      ref={box}
      type="checkbox"
      aria-label={label}
      aria-checked={state === 'some' ? 'mixed' : state === 'all'}
      data-select-all={state}
      checked={state === 'all'}
      disabled={group.length === 0}
      className="size-3.5 shrink-0 cursor-default"
      onChange={() => api.toggleGroup(group)}
    />
  )
}

/** One of the selection bar's moves. */
export interface SelectionAction {
  label: string
  run: (paths: string[]) => Promise<void>
}

/**
 * The floating bar a selection brings up: "N selected", the view's moves and
 * Clear. A move runs on the selected paths in the order shown, then clears
 * the selection; a failure keeps it and shows why.
 */
export function SelectionBar({ api, actions }: { api: SelectionApi; actions: readonly SelectionAction[] }) {
  const [problem, setProblem] = useState<string | null>(null)
  const count = api.selected.length
  if (count === 0) return null
  return (
    <div
      role="toolbar"
      aria-label="Selection"
      className="border-border bg-background absolute bottom-4 left-1/2 z-20 flex -translate-x-1/2 items-center gap-1 rounded-md border px-2 py-1 text-sm shadow-lg"
    >
      <span data-selected-count={count} className="px-1 font-medium">
        {count} selected
      </span>
      {actions.map((action) => (
        <button
          key={action.label}
          type="button"
          className="hover:bg-muted rounded px-2 py-0.5"
          onClick={() => {
            setProblem(null)
            action.run(api.selected).then(
              () => api.clear(),
              (error: unknown) => setProblem(error instanceof Error ? error.message : String(error)),
            )
          }}
        >
          {action.label}
        </button>
      ))}
      <button type="button" className="hover:bg-muted text-muted-foreground rounded px-2 py-0.5" onClick={() => api.clear()}>
        Clear
      </button>
      {problem && (
        <span role="alert" className="text-red-700">
          {problem}
        </span>
      )}
    </div>
  )
}
