import { useLayoutEffect, useRef, type DragEvent, type KeyboardEvent } from 'react'
import type { Board } from '../../../shared/board'
import { closedColumns, landsAfter, selectionDrop, takesCard, type BoardMove } from '../../../shared/boardMoves'
import type { State, StateSources, WorkItem } from '../../../shared/workItems'
import { WORK_ITEM_DRAG_TYPE } from '../shell/items'
import { announceChanges } from '../workspaceChanges'

/** The drag payload: a Work Item's path, on the Board's own type so other drop targets ignore it. */
export const BOARD_DRAG_TYPE = 'application/x-pm-board-work-item'

/** Moves a Work Item, then tells open tabs and the Board about every file written (the main process never echoes its own writes). */
export async function moveOnBoard(move: BoardMove): Promise<void> {
  const { written } = await window.desktop.workItems.move(move)
  announceChanges(written)
}

/** Moves a dropped selection (Work Item 234): one move after another, so each lands below the one before it. */
async function moveSelectionOnBoard(moves: readonly BoardMove[]): Promise<void> {
  const written = new Set<string>()
  try {
    for (const move of moves) for (const path of (await window.desktop.workItems.move(move)).written) written.add(path)
  } finally {
    announceChanges([...written])
  }
}

interface Spot {
  column: number
  index: number
}

/**
 * Drag and keyboard moves for one Board, as event handlers for the element
 * that holds its bands: they find Work Items by `data-path` (a Work Item's
 * identity, since an ID is unique only within its Repo) and a Column's cells
 * by `data-column` (its heading by `data-column-header`), so the Work Items
 * and cells themselves need nothing but `draggable`. Arrows move focus, ⌥ + arrows move the focused Work Item
 * (left and right change Column, up and down reorder), and focus follows it.
 * Dragging one of the `selected` Work Items (Work Item 234, their paths in
 * the order shown) drags them all, under the same drop rules as one. A Work
 * Item only moves to a State its type has in `states` (an ADO process's differ
 * by type), so ⌥ + ← and → skip the Columns it can't be in, and a drag marks
 * the Columns that any dragged Work Item can't be in (`data-unavailable`) and
 * can't drop there.
 */
export function useBoardMoves(board: Board, selected: readonly string[], states: StateSources) {
  const container = useRef<HTMLDivElement>(null)
  /** The Work Items being dragged: the one picked up, or the whole selection it's part of. */
  const dragging = useRef<string[] | null>(null)
  /** A keyboard move on its way: its Work Item keeps focus until it lands after `after` in `column`. */
  const pending = useRef<{ path: string; column: State; after: string | null } | null>(null)

  const find = (path: string): Spot | null => {
    for (const [column, { workItems }] of board.columns.entries()) {
      const index = workItems.findIndex((entry) => entry.item.path === path)
      if (index !== -1) return { column, index }
    }
    return null
  }
  const pathAt = (column: number, index: number) => board.columns[column]?.workItems[index]?.item.path ?? null
  const shownItems = () => board.columns.flatMap((c) => c.workItems.map((entry) => entry.item))
  /** The Columns the Work Items at `paths` can't all go to, whether they're on show or gone since. */
  const closedTo = (paths: readonly string[]) =>
    closedColumns(
      states,
      shownItems().filter((item) => paths.includes(item.path)),
      board.columns.map((column) => column.name),
    )
  /** Marks the cells and headings of the `closed` Columns, and only those. */
  const mark = (closed: readonly State[]) => {
    for (const element of container.current?.querySelectorAll<HTMLElement>('[data-column], [data-column-header]') ?? []) {
      element.toggleAttribute('data-unavailable', closed.includes(element.dataset.column ?? element.dataset.columnHeader!))
    }
  }
  /** `BoardMove.after` for a spot in a Column counted without the moved Work Item; it stays in its own Repo. */
  const afterAt = (path: string, column: number, index: number) => {
    const items = board.columns[column]!.workItems.map((entry) => entry.item)
    const repo = board.columns.flatMap((c) => c.workItems).find((entry) => entry.item.path === path)?.item.repo ?? ''
    return landsAfter(
      items.filter((item) => item.path !== path),
      index,
      repo,
    )
  }
  const elementOf = (path: string) => container.current?.querySelector<HTMLElement>(`[data-path="${CSS.escape(path)}"]`) ?? null

  // Moving a Work Item to another Column remounts it, and reordering may drop focus: put it back.
  useLayoutEffect(() => {
    const move = pending.current
    if (!move) return
    const element = elementOf(move.path)
    const active = document.activeElement
    const focusLost = !active || active === document.body || container.current?.contains(active)
    if (element && active !== element && focusLost) element.focus()
    const spot = find(move.path)
    if (spot && board.columns[spot.column]!.name === move.column && afterAt(move.path, spot.column, spot.index) === move.after) {
      pending.current = null
    }
  })

  const move = (path: string, to: Spot) => {
    const column = board.columns[to.column]!
    const after = afterAt(path, to.column, to.index)
    pending.current = { path, column: column.name, after }
    void moveOnBoard({ path, state: column.name, after }).catch((error: unknown) => {
      pending.current = null
      console.error(error)
    })
  }

  const onKeyDown = (event: KeyboardEvent) => {
    const element = (event.target as HTMLElement).closest<HTMLElement>('[data-path]')
    if (!element || element !== event.target) return
    const path = element.dataset.path!
    const spot = find(path)
    if (!spot) return
    const { column, index } = spot
    const step = { ArrowUp: [0, -1], ArrowDown: [0, 1], ArrowLeft: [-1, 0], ArrowRight: [1, 0] }[event.key]
    if (!step || event.metaKey || event.ctrlKey || event.shiftKey) return
    event.preventDefault()
    const [dx, dy] = step as [number, number]

    if (event.altKey) {
      if (dy !== 0) {
        const target = index + dy
        if (target < 0 || target >= board.columns[column]!.workItems.length) return
        move(path, { column, index: target })
      } else {
        let target = column + dx
        const closed = closedTo([path])
        while (board.columns[target] && closed.includes(board.columns[target]!.name)) target += dx
        if (!board.columns[target]) return
        move(path, { column: target, index })
      }
      return
    }

    if (dy !== 0) {
      const next = board.columns[column]!.workItems[index + dy]
      if (next) elementOf(next.item.path)?.focus()
      return
    }
    // Across: the nearest Column with Work Items, at the same height or its last.
    for (let target = column + dx; target >= 0 && target < board.columns.length; target += dx) {
      const { workItems } = board.columns[target]!
      if (workItems.length === 0) continue
      elementOf(workItems[Math.min(index, workItems.length - 1)]!.item.path)?.focus()
      return
    }
  }

  const onDragStart = (event: DragEvent) => {
    const element = (event.target as HTMLElement).closest<HTMLElement>('[data-path]')
    const spot = element && find(element.dataset.path!)
    if (!spot) return
    const path = pathAt(spot.column, spot.index)!
    dragging.current = selected.length > 1 && selected.includes(path) ? [...selected] : [path]
    event.dataTransfer.setData(BOARD_DRAG_TYPE, path)
    event.dataTransfer.setData(WORK_ITEM_DRAG_TYPE, path)
    event.dataTransfer.effectAllowed = 'move'
    mark(closedTo(dragging.current))
  }

  /**
   * The Column under the pointer and where in it: before the first of the
   * Column's Work Items whose middle is below the pointer. A Column is its
   * cells (`data-column`, one per box it crosses), in band order, so when the
   * pointer is over no cell (a header, a gap) the Column is the one whose
   * heading it is under.
   */
  const dropSpot = (event: DragEvent): Spot | null => {
    const cell = (event.target as HTMLElement).closest<HTMLElement>('[data-column]')
    const heading = [...(container.current?.querySelectorAll<HTMLElement>('[data-column-header]') ?? [])].find((element) => {
      const rect = element.getBoundingClientRect()
      return rect.left <= event.clientX && event.clientX < rect.right
    })
    const name = cell?.dataset.column ?? heading?.dataset.columnHeader
    const column = board.columns.findIndex((c) => c.name === name)
    if (column === -1) return null
    const elements = [...(container.current?.querySelectorAll<HTMLElement>(`[data-column="${name}"] [data-path]`) ?? [])].filter(
      (element) => !dragging.current?.includes(element.dataset.path!),
    )
    const index = elements.findIndex((element) => {
      const rect = element.getBoundingClientRect()
      return event.clientY < rect.top + rect.height / 2
    })
    return { column, index: index === -1 ? elements.length : index }
  }

  const accepts = (event: DragEvent) => event.dataTransfer.types.includes(BOARD_DRAG_TYPE) && dragging.current !== null

  const onDragOver = (event: DragEvent) => {
    const spot = accepts(event) ? dropSpot(event) : null
    if (!spot || closedTo(dragging.current!).includes(board.columns[spot.column]!.name)) return
    event.preventDefault()
    event.dataTransfer.dropEffect = 'move'
  }

  const onDrop = (event: DragEvent) => {
    if (!accepts(event)) return
    const spot = dropSpot(event)
    const paths = dragging.current!
    dragging.current = null
    mark([]) // the dragged card may be remounted by the move, and never hear its `dragend`
    if (!spot) return
    event.preventDefault()
    const column = board.columns[spot.column]!
    if (closedTo(paths).includes(column.name)) return
    const items = shownItems()
    const moved = paths.flatMap((path) => items.filter((item) => item.path === path))
    if (moved.length === 0) return
    if (paths.length > 1) {
      const moves = selectionDrop(column.workItems.map((entry) => entry.item), moved, spot.index, column.name)
      void moveSelectionOnBoard(moves).catch((error: unknown) => console.error(error))
      return
    }
    const path = moved[0]!.path
    // The drop index counts the Column without the dragged Work Item.
    const after = afterAt(path, spot.column, spot.index)
    void moveOnBoard({ path, state: column.name, after }).catch((error: unknown) => console.error(error))
  }

  const onDragEnd = () => {
    dragging.current = null
    mark([])
  }

  return { ref: container, onKeyDown, onDragStart, onDragOver, onDrop, onDragEnd }
}
