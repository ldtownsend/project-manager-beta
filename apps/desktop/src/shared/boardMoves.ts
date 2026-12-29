// Moving a Work Item on the Board, as a pure plan of frontmatter edits: the
// main process applies them with `setFields`, so only the keys named change.
// Kept apart from the Board's arrangement (board.ts) so drags, the keyboard
// and anything else that reorders share one ranking rule.

import { byRank, LEVEL_TYPES } from './board'
import { asStateSources, canBeIn, stateRefusal, validItems, workItemKey, type CheckedWorkItem, type State, type StateSources, type WorkItem, type WorkspaceState } from './workItems'

/** Put the Work Item at `path` into the Column for `state`, just after `after` (null: at the top). */
export interface BoardMove {
  path: string
  state: State
  /** The Work Item it lands below; null for the top of the Column. One not in the Column puts it at the bottom. */
  after: string | null
}

/** Frontmatter keys to set on one Work Item. */
export interface FieldWrite {
  path: string
  fields: { state?: State; rank: number; updated?: string }
}

/** Neighbours closer than this have no room between them: renumber rather than write ever longer decimals. */
const MIN_GAP = 1e-6

/**
 * The edits a move makes. A reorder writes only the moved file, ranked at the
 * midpoint of its new neighbours; with no room there the whole Column is
 * renumbered 1, 2, 3… (rank-only edits, which never stamp `updated`). A move
 * to another Column also sets the State and stamps `updated`. The Column is
 * every Work Item at the moved one's level in that State, filtered out or not,
 * so ranks stay consistent across Board views, within the moved one's Repo:
 * an `after` in another Repo counts as not in the Column.
 */
export function planBoardMove(
  checked: readonly CheckedWorkItem[],
  move: BoardMove,
  states: readonly WorkspaceState[] | StateSources,
  now: Date,
): FieldWrite[] {
  const valid = validItems(checked)
  const moved = valid.find((item) => item.path === move.path)
  if (!moved) throw new Error(`${move.path} isn't on the Board`)
  const sources = asStateSources(states)
  const changesState = moved.state !== move.state
  if (changesState && !canBeIn(sources, moved, move.state)) throw new Error(stateRefusal(sources, moved, move.state))
  const types = Object.values(LEVEL_TYPES).find((level) => level.includes(moved.type))!

  // Ranks are compared within one Repo only, so a move never writes another Repo's files.
  const inColumn = valid
    .filter((item) => item.repo === moved.repo && types.includes(item.type) && item.state === move.state)
    .sort(byRank)
  const others = inColumn.filter((item) => item !== moved)
  const index = move.after === null ? 0 : others.findIndex((item) => item.path === move.after) + 1 || others.length

  if (!changesState && inColumn.indexOf(moved) === index) return []
  const stateFields = changesState ? { state: move.state, updated: now.toISOString() } : {}
  return placeAt(others, moved, index, stateFields)
}

/** Re-rank a Work Item within its Queue (the Backlog table, Work Item 235): just after `after` (null: at the top). */
export interface QueueRankMove {
  path: string
  /** The Work Item it lands below; null for the top of its Repo's part of the Queue. One not there puts it at the bottom. */
  after: string | null
}

/**
 * The edits a re-rank in a Queue's table makes, under the Board's rule
 * (`planBoardMove`): the midpoint of its new neighbours, or with no room its
 * siblings renumbered 1, 2, 3…, rank only, never stamping `updated`. Its
 * neighbours are its siblings in the Backlog's outline (Work Item 240): the
 * Work Items in its Queue and Repo under the same Parent (that Parent in any
 * Queue), or the top-level ones when its Parent isn't found in its Repo, of
 * any type and State, filtered out or not, in rank order.
 */
export function planQueueRank(checked: readonly CheckedWorkItem[], move: QueueRankMove): FieldWrite[] {
  const valid = validItems(checked)
  const moved = valid.find((item) => item.path === move.path)
  if (!moved) throw new Error(`${move.path} isn't a Work Item`)
  const group = siblingGroup(valid)
  const inQueue = valid.filter((item) => item.repo === moved.repo && item.queue === moved.queue && group(item) === group(moved)).sort(byRank)
  const others = inQueue.filter((item) => item !== moved)
  const index = move.after === null ? 0 : others.findIndex((item) => item.path === move.after) + 1 || others.length
  if (inQueue.indexOf(moved) === index) return []
  return placeAt(others, moved, index, {})
}

/** Which siblings a Work Item ranks among: its Parent's key when that's found in its Repo, else `top`. */
export function siblingGroup(valid: readonly WorkItem[]): (item: WorkItem) => string {
  const keys = new Set(valid.map((item) => workItemKey(item.repo, item.id)))
  return (item) => {
    const key = item.parent === undefined ? null : workItemKey(item.repo, item.parent)
    return key !== null && keys.has(key) ? key : `${item.repo}\0top`
  }
}

/**
 * The writes that put `moved` at `index` of `others` (its neighbours in order, without it): its rank
 * at the midpoint, with `fields`; or, with no room, every one renumbered 1, 2, 3… (rank only for the rest).
 */
function placeAt(others: readonly WorkItem[], moved: WorkItem, index: number, fields: Omit<FieldWrite['fields'], 'rank'>): FieldWrite[] {
  const rank = rankBetween(others[index - 1], others[index], moved)
  if (rank !== null) return [{ path: moved.path, fields: { ...fields, rank } }]

  const order = [...others.slice(0, index), moved, ...others.slice(index)]
  return order.flatMap((item, i): FieldWrite[] => {
    if (item === moved) return [{ path: item.path, fields: { ...fields, rank: i + 1 } }]
    return item.rank === i + 1 ? [] : [{ path: item.path, fields: { rank: i + 1 } }]
  })
}

/** A rank between two neighbours, or null if they leave no room (or aren't ranked). */
function rankBetween(above: WorkItem | undefined, below: WorkItem | undefined, moved: WorkItem): number | null {
  if (!above && !below) return moved.rank ?? 1
  if (above && !below) return above.rank === undefined ? null : Math.floor(above.rank) + 1
  if (!above) return below!.rank === undefined ? null : Math.ceil(below!.rank) - 1
  if (above.rank === undefined || below!.rank === undefined || below!.rank - above.rank <= MIN_GAP) return null
  return (above.rank + below!.rank) / 2
}

/**
 * Where a drop or keyboard move at `index` lands, as `BoardMove.after`: in the
 * Column's shown order without the moved Work Item (`others`), the nearest
 * Work Item above `index` in the moved one's Repo, or null for the top of that
 * Repo. A Work Item never leaves its Repo, so a spot among another Repo's
 * Work Items lands at the nearer end of its own.
 */
export function landsAfter(others: readonly WorkItem[], index: number, repo: string): string | null {
  for (let i = Math.min(index, others.length) - 1; i >= 0; i--) if (others[i]!.repo === repo) return others[i]!.path
  return null
}

/** Whether a card may go to the Column for `state`: it's there already, or its type has that State. */
export function takesCard(sources: StateSources, item: WorkItem, state: State): boolean {
  return item.state === state || canBeIn(sources, item, state)
}

/**
 * The Columns a drag of `dragged` may not drop on: every one that any of them
 * can't go to (an ADO process's States differ by type), so a selection moves
 * whole (Work Item 234) or not at all.
 */
export function closedColumns(sources: StateSources, dragged: readonly WorkItem[], columns: readonly State[]): State[] {
  return columns.filter((state) => !dragged.every((item) => takesCard(sources, item, state)))
}

/**
 * Dropping a selection (Work Item 234) at `index` of a Column, counted in its
 * shown order without the moved Work Items: one `BoardMove` each, to apply in
 * turn. The first from each Repo lands where one card would (`landsAfter`),
 * and each after it just below the one before from its Repo, so they keep the
 * order shown. Only the moved Work Items change: nothing cascades.
 */
export function selectionDrop(column: readonly WorkItem[], moved: readonly WorkItem[], index: number, state: State): BoardMove[] {
  return rowsDrop(column, moved, index).map((move) => ({ ...move, state }))
}

/**
 * Dropping several Work Items at `index` of a list in its shown order (a Column, or a table's rows),
 * counted without the moved ones: where each lands, to apply in turn. The first from each Repo lands
 * where one would (`landsAfter`), and each after it just below the one before from its Repo.
 */
export function rowsDrop(shown: readonly WorkItem[], moved: readonly WorkItem[], index: number): QueueRankMove[] {
  const paths = new Set(moved.map((item) => item.path))
  const others = shown.filter((item) => !paths.has(item.path))
  const last = new Map<string, string>()
  return moved.map((item) => {
    const after = last.has(item.repo) ? last.get(item.repo)! : landsAfter(others, index, item.repo)
    last.set(item.repo, item.path)
    return { path: item.path, after }
  })
}
