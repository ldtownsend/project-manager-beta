import { useLayoutEffect, useRef, type DragEvent, type KeyboardEvent } from 'react'
import type { QueueRankMove } from '../../../shared/boardMoves'
import type { RowMovePlan } from '../../../shared/queueTable'
import { WORK_ITEM_DRAG_TYPE } from '../shell/items'

/** The drag payload of a table row: its path, on the table's own type so other drop targets ignore it. */
export const ROW_DRAG_TYPE = 'application/x-pm-table-work-item'

/**
 * Re-ranking a Queue's table by hand (the Backlog, Work Items 235 and 240), as
 * event handlers for the element that holds its rows: they find rows by
 * `data-path`, in the order `plan` was made from. Dragging a row drops it
 * between the two rows around the pointer, carrying what `plan` says goes
 * with it, and dragging one of the `selected` (their paths in the order
 * shown) drags them all; a drop `plan` refuses does nothing. On a focused
 * row ↑ and ↓ move focus, and ⌥ + ↑ or ↓ moves the row, focus following it.
 * `rerank` applies the moves, one after another.
 */
export function useRowMoves(plan: RowMovePlan, selected: readonly string[], rerank: (moves: QueueRankMove[]) => Promise<void>) {
  const container = useRef<HTMLTableSectionElement>(null)
  const dragging = useRef<string[] | null>(null)
  /** A keyboard move on its way: its row keeps focus until it has landed. */
  const pending = useRef<QueueRankMove | null>(null)

  const rowElements = () => [...(container.current?.querySelectorAll<HTMLElement>('[data-path]') ?? [])]
  const elementOf = (path: string) => container.current?.querySelector<HTMLElement>(`[data-path="${CSS.escape(path)}"]`) ?? null
  const rerankOrLog = (moves: QueueRankMove[]) => void rerank(moves).catch((error: unknown) => console.error(error))

  // Reordering may drop focus from the moved row: put it back.
  useLayoutEffect(() => {
    const move = pending.current
    if (!move) return
    const element = elementOf(move.path)
    const active = document.activeElement
    if (element && active !== element && (!active || active === document.body || container.current?.contains(active))) element.focus()
    if (!element || plan.landed(move)) pending.current = null
  })

  const onKeyDown = (event: KeyboardEvent) => {
    const element = (event.target as HTMLElement).closest<HTMLElement>('[data-path]')
    if (!element || element !== event.target) return
    const step = ({ ArrowUp: -1, ArrowDown: 1 } as const)[event.key as 'ArrowUp' | 'ArrowDown']
    if (step === undefined || event.metaKey || event.ctrlKey || event.shiftKey) return
    event.preventDefault()
    if (!event.altKey) {
      const elements = rowElements()
      elements[elements.indexOf(element) + step]?.focus()
      return
    }
    const move = plan.step(element.dataset.path!, step)
    if (!move) return
    pending.current = move
    void rerank([move]).catch((error: unknown) => {
      pending.current = null
      console.error(error)
    })
  }

  const onDragStart = (event: DragEvent) => {
    const row = (event.target as HTMLElement).closest<HTMLElement>('[data-path]')
    const path = row?.dataset.path
    if (!path || !row.draggable) return
    dragging.current = selected.length > 1 && selected.includes(path) ? [...selected] : [path]
    event.dataTransfer.setData(ROW_DRAG_TYPE, path)
    event.dataTransfer.setData(WORK_ITEM_DRAG_TYPE, path)
    event.dataTransfer.effectAllowed = 'move'
  }

  /** Where among the rows not carried the pointer is: before the first whose middle is below it. */
  const dropIndex = (event: DragEvent, paths: readonly string[]) => {
    const carried = new Set(plan.carried(paths))
    const rows = rowElements().filter((row) => !carried.has(row.dataset.path!))
    const index = rows.findIndex((row) => {
      const rect = row.getBoundingClientRect()
      return event.clientY < rect.top + rect.height / 2
    })
    return index === -1 ? rows.length : index
  }

  const accepts = (event: DragEvent) => event.dataTransfer.types.includes(ROW_DRAG_TYPE) && dragging.current !== null

  const onDragOver = (event: DragEvent) => {
    if (!accepts(event) || plan.drop(dragging.current!, dropIndex(event, dragging.current!)) === null) return
    event.preventDefault()
    event.dataTransfer.dropEffect = 'move'
  }

  const onDrop = (event: DragEvent) => {
    if (!accepts(event)) return
    event.preventDefault()
    const paths = dragging.current!
    dragging.current = null
    const moves = plan.drop(paths, dropIndex(event, paths))
    if (moves) rerankOrLog(moves)
  }

  const onDragEnd = () => {
    dragging.current = null
  }

  return { ref: container, onKeyDown, onDragStart, onDragOver, onDrop, onDragEnd }
}
