// The Backlog's table (Work Item 235) and the Archive's (236), as
// pure functions over checked Work Items: which rows a Queue's table lists,
// in what order, what its filters narrow, and which chosen Custom fields it
// shows as columns. No UI here.

import { byRank, byRepo } from './board'
import { siblingGroup, type QueueRankMove } from './boardMoves'
import { repoBoard, type BoardSettingsByRepo } from './boardSettings'
import { customFieldAccess } from './customFields'
import { shownCustomFields, type ShownCustomField } from './customFieldValues'
import {
  fieldDefinitionsFor,
  hasFamily,
  parentLookup,
  validItems,
  type CheckedWorkItem,
  type Queue,
  type StateSources,
  type WorkItem,
  type WorkItemType,
} from './workItems'

/** What narrows a Queue's table. Each part left empty means "any". */
export interface TableFilter {
  /** Matches titles, ignoring case. */
  text: string
  /** Only these types: the filter bar's pills. */
  types: WorkItemType[]
  /** Only this Repo (`''` the home repo); null for every Repo. */
  repo: string | null
  /** Only Work Items in a done State (the Backlog's "Only done ⚠"). */
  onlyDone: boolean
}

export const NO_TABLE_FILTER: TableFilter = { text: '', types: [], repo: null, onlyDone: false }

/** One row of a Queue's table. */
export interface TableRow {
  item: WorkItem
  /** Its Parent, looked up in its own Repo and in every Queue. */
  parent?: WorkItem
  /** The Parent's Queue, only when it isn't the row's own. */
  parentQueue?: Queue
}

/**
 * The rows of `queue`'s table: its valid Work Items that `filter` lets
 * through, ordered by `order` (the Backlog's is Repo by Repo, then rank).
 */
export function queueRows(
  checked: readonly CheckedWorkItem[],
  queue: Queue,
  filter: TableFilter,
  order: (a: WorkItem, b: WorkItem) => number,
): TableRow[] {
  const valid = validItems(checked)
  const parentOf = parentLookup(valid)
  const text = filter.text.trim().toLowerCase()
  return valid
    .filter(
      (item) =>
        item.queue === queue &&
        (text === '' || item.title.toLowerCase().includes(text)) &&
        (filter.types.length === 0 || filter.types.includes(item.type)) &&
        (filter.repo === null || item.repo === filter.repo) &&
        (!filter.onlyDone || item.done),
    )
    .sort(order)
    .map((item): TableRow => {
      const parent = parentOf(item)
      if (!parent) return { item }
      return parent.queue === queue ? { item, parent } : { item, parent, parentQueue: parent.queue }
    })
}

/** The Backlog's order: Repo by Repo (home first), each by rank, as a re-rank counts it. */
export const backlogOrder = (a: WorkItem, b: WorkItem): number => byRepo(a.repo, b.repo) || byRank(a, b)

/** A row's place in the Backlog's outline (Work Item 240). */
export interface OutlinePlace {
  /** How far it is indented: 0 for the top level. */
  depth: number
  /**
   * Shown only for the rows under it, so it can't be selected or dragged:
   * `queue` for a Parent in another Queue, `filter` for an ancestor the filter
   * doesn't match. Absent for a row of its own.
   */
  context?: 'queue' | 'filter'
  /** Whether rows sit under it (shown, or collapsed out of sight): it gets a ▸/▾ toggle. */
  hasChildren: boolean
  /** The siblings it ranks among, as `siblingGroup` keys them: a re-rank stays inside it. */
  group: string
}

/** One row of the Backlog's outline. */
export type OutlineRow = TableRow & OutlinePlace

/**
 * The Backlog as an outline: each Work Item under its Parent (Epic, Feature,
 * then User Stories and Bugs, with Issues under either), siblings by rank, the top level Repo by Repo, each
 * by rank. A Parent in Active or the Archive is shown once as a context row,
 * where it would sit by its own rank, with its Backlog children under it (a
 * Parent missing from its Repo makes a Work Item invalid, so it isn't listed). The
 * filter keeps the rows it matches and their ancestors, an ancestor it doesn't
 * match as context. Rows under a path in `collapsed` are left out.
 */
export function backlogOutline(checked: readonly CheckedWorkItem[], filter: TableFilter, collapsed: ReadonlySet<string>): OutlineRow[] {
  const valid = validItems(checked)
  const parentOf = parentLookup(valid)
  const matching = new Set(queueRows(checked, 'Backlog', filter, backlogOrder).map((row) => row.item))
  const backlog = valid.filter((item) => item.queue === 'Backlog' && (filter.repo === null || item.repo === filter.repo))

  // The outline's nodes: the Backlog, and the Parents outside it of Work Items in it.
  const nodes = new Set<WorkItem>(backlog)
  for (const item of backlog) {
    const parent = parentOf(item)
    if (parent && parent.queue !== 'Backlog') nodes.add(parent)
  }
  const children = new Map<WorkItem | null, WorkItem[]>()
  for (const node of nodes) {
    const parent = parentOf(node)
    const under = parent && nodes.has(parent) ? parent : null
    children.set(under, [...(children.get(under) ?? []), node])
  }
  // A node is shown when it matches or something under it does (the outline is three deep at most, so this ends).
  const isShown = (node: WorkItem): boolean => matching.has(node) || (children.get(node) ?? []).some(isShown)

  const group = siblingGroup(valid)
  const top = (children.get(null) ?? []).filter(isShown).sort(backlogOrder)
  const kidsOf = (item: WorkItem) => (children.get(item) ?? []).filter(isShown).sort(byRank)
  return walkOutline(top, kidsOf, collapsed, (item, depth, hasChildren) => {
    const parent = parentOf(item)
    const context = item.queue !== 'Backlog' ? 'queue' : matching.has(item) ? undefined : 'filter'
    return {
      item,
      ...(parent && { parent }),
      ...(parent && parent.queue !== 'Backlog' && { parentQueue: parent.queue }),
      depth,
      ...(context && { context }),
      hasChildren,
      group: group(item),
    }
  })
}

/**
 * An outline's rows, depth first: each of `top` at depth 0, then what `kidsOf` puts under it (in
 * the order given) one deeper, leaving out the rows under a path in `collapsed`. `row` makes each.
 * The check's Parent types (Epic, Feature, then User Stories, Bugs and Issues) keep the outline three deep, so this never loops.
 */
function walkOutline(
  top: readonly WorkItem[],
  kidsOf: (item: WorkItem) => WorkItem[],
  collapsed: ReadonlySet<string>,
  row: (item: WorkItem, depth: number, hasChildren: boolean) => OutlineRow,
): OutlineRow[] {
  const rows: OutlineRow[] = []
  const walk = (items: readonly WorkItem[], depth: number) => {
    for (const item of items) {
      const kids = kidsOf(item)
      rows.push(row(item, depth, kids.length > 0))
      if (kids.length > 0 && !collapsed.has(item.path)) walk(kids, depth + 1)
    }
  }
  walk(top, 0)
  return rows
}

/**
 * A Work Item's family (#202, Work Item 247): an Epic or Feature and every descendant, whatever
 * their Queue, shown in the Board tab's family view. `missing` when no file is at the root's path;
 * `invalid` when its file breaks the rules or it is no longer an Epic or Feature.
 */
export type FamilyOutline =
  | {
      status: 'shown'
      root: WorkItem
      /** The root, then its descendants as an outline, siblings by rank; each item carries its own Queue, State and `done`. */
      rows: OutlineRow[]
      /** How many descendants (the root left out) are in a done State, of all of them, collapsed or not. */
      done: number
      total: number
    }
  | { status: 'missing' | 'invalid' }

/**
 * The family of the Work Item at `root`, as an outline in the Backlog's order (rank among
 * siblings) across every Queue. No table filter narrows it: the family is always shown whole.
 * Rows under a path in `collapsed` are left out of `rows`, not of the counts.
 */
export function familyOutline(checked: readonly CheckedWorkItem[], root: string, collapsed: ReadonlySet<string>): FamilyOutline {
  const found = checked.find((c) => c.path === root)
  if (!found) return { status: 'missing' }
  if (found.status !== 'valid' || !hasFamily(found.item.type)) return { status: 'invalid' }
  const valid = validItems(checked)
  const parentOf = parentLookup(valid)
  const children = new Map<WorkItem, WorkItem[]>()
  for (const item of valid) {
    const parent = parentOf(item)
    if (parent) children.set(parent, [...(children.get(parent) ?? []), item])
  }
  const kidsOf = (item: WorkItem) => [...(children.get(item) ?? [])].sort(byRank)
  const group = siblingGroup(valid)
  const descendants = walkOutline(kidsOf(found.item), kidsOf, new Set(), (item, depth, hasChildren) => ({ item, depth, hasChildren, group: group(item) }))
  const rows = walkOutline([found.item], kidsOf, collapsed, (item, depth, hasChildren) => {
    const parent = item === found.item ? undefined : parentOf(item)
    return { item, ...(parent && { parent }), depth, hasChildren, group: group(item) }
  })
  return { status: 'shown', root: found.item, rows, done: descendants.filter((row) => row.item.done).length, total: descendants.length }
}

/**
 * How a table's rows are re-ranked by hand, over the rows shown, in order: a
 * drag carries rows along, a drop lands them (or is refused), ⌥ + ↑ or ↓ steps
 * a row, and a move has landed once the rows show it where it went.
 */
export interface RowMovePlan {
  /** The rows a drag of `paths` takes along, in the order shown. */
  carried(paths: readonly string[]): string[]
  /** Where `paths` land when dropped at `index` of the rows not carried, to apply in turn; null refuses the drop. */
  drop(paths: readonly string[], index: number): QueueRankMove[] | null
  /** ⌥ + ↑ (-1) or ↓ (1) on the row at `path`; null when it can't go that way. */
  step(path: string, step: -1 | 1): QueueRankMove | null
  /** Whether the rows shown have `move` applied. */
  landed(move: QueueRankMove): boolean
}

/**
 * Re-ranking the Backlog's outline (Work Item 240): a row moves among its
 * siblings only, carrying what's shown under it. A drop lands after the
 * sibling above it, or at the top of its group, and one outside its group
 * (or of rows from several groups) is refused. A context row is never moved,
 * and one in another Queue is no sibling to land after: its ranks are another
 * Queue's.
 */
export function outlineMoves(rows: readonly OutlineRow[]): RowMovePlan {
  const at = new Map(rows.map((row, index) => [row.item.path, index]))
  const sibling = (row: OutlineRow | undefined, group: string) => row !== undefined && row.group === group && row.context !== 'queue'
  /** The sibling in `group` nearest above `index` of `list`, as `after`. */
  const afterAbove = (list: readonly OutlineRow[], index: number, group: string) => {
    for (let i = index - 1; i >= 0; i--) if (sibling(list[i], group)) return list[i]!.item.path
    return null
  }
  const carried = (paths: readonly string[]) => {
    const taken = new Set<number>()
    for (const path of paths) {
      const start = at.get(path)
      if (start === undefined) continue
      taken.add(start)
      for (let i = start + 1; i < rows.length && rows[i]!.depth > rows[start]!.depth; i++) taken.add(i)
    }
    return [...taken].sort((a, b) => a - b).map((i) => rows[i]!.item.path)
  }
  return {
    carried,
    drop(paths, index) {
      const moved = rows.filter((row) => paths.includes(row.item.path))
      const group = moved[0]?.group
      if (group === undefined || moved.some((row) => row.context !== undefined || row.group !== group)) return null
      const depth = moved[0]!.depth
      const gone = new Set(carried(paths))
      const others = rows.filter((row) => !gone.has(row.item.path))
      const below = others[index]
      // Just above a sibling, or just below one and all that's shown under it.
      let fits = below?.group === group
      if (!fits) {
        let i = index - 1
        while (i >= 0 && others[i]!.depth > depth) i--
        fits = i >= 0 && others[i]!.group === group && (below === undefined || below.depth <= depth)
      }
      if (!fits) return null
      let after = afterAbove(others, index, group)
      return moved.map((row) => {
        const move = { path: row.item.path, after }
        after = row.item.path
        return move
      })
    },
    step(path, step) {
      const row = rows[at.get(path) ?? -1]
      if (!row || row.context !== undefined) return null
      const siblings = rows.filter((other) => sibling(other, row.group))
      const index = siblings.indexOf(row)
      const next = siblings[index + step]
      if (!next) return null
      return { path, after: step === 1 ? next.item.path : (siblings[index - 2]?.item.path ?? null) }
    },
    landed(move) {
      const index = at.get(move.path)
      return index !== undefined && afterAbove(rows, index, rows[index]!.group) === move.after
    },
  }
}

/**
 * The Archive's order: newest first by `updated` (one never stamped last),
 * then by Repo and ID so a tie stays put.
 */
export const archiveOrder = (a: WorkItem, b: WorkItem): number =>
  (b.updated ?? '').localeCompare(a.updated ?? '') || byRepo(a.repo, b.repo) || b.id - a.id

/** The Archive's rows: one flat list, newest first, for `archiveMonth` to head by month. */
export function archiveRows(checked: readonly CheckedWorkItem[], filter: TableFilter): TableRow[] {
  return queueRows(checked, 'Archive', { ...filter, onlyDone: false }, archiveOrder)
}

/** An `updated` stamp as a Date; null for none, or one that won't parse. */
export function parseStamp(updated: string | undefined): Date | null {
  const date = updated === undefined ? null : new Date(updated)
  return date && !Number.isNaN(date.getTime()) ? date : null
}

/** The local month an `updated` stamp falls in, as `YYYY-MM`; `''` for none (or one that won't parse). */
export function archiveMonth(updated: string | undefined): string {
  const date = parseStamp(updated)
  if (!date) return ''
  return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}`
}

/** The Repos holding valid Work Items, home first, for a table's Repo filter. */
export function tableRepos(checked: readonly CheckedWorkItem[]): string[] {
  return [...new Set(checked.flatMap((c) => (c.status === 'valid' ? [c.repo] : [])))].sort(byRepo)
}

/** A chosen Custom field shown as a table column (docs/specs/board-settings-custom-fields.md, section 8). */
export interface CustomFieldColumn {
  referenceName: string
  /** The display name, its header. */
  name: string
}

const sameName = (a: string, b: string) => a.toLowerCase() === b.toLowerCase()

/**
 * The Custom field columns of a table showing `repos` (in the order given): the union of
 * their Board settings' `fields`, matched by reference name ignoring case, in the first
 * Repo's order and then each other's new ones. A field gets a column only when a Repo that
 * chose it has a cached type defining it and it isn't never shown, as a card shows it, so a
 * Local Repo, or one whose definitions aren't cached yet, adds none. The header is the
 * display name from the first such Repo.
 */
export function customFieldColumns(repos: readonly string[], boards: BoardSettingsByRepo, sources: StateSources): CustomFieldColumn[] {
  const columns: (CustomFieldColumn | { referenceName: string; name: null })[] = []
  for (const repo of repos) {
    const own = sources.repos[repo]
    const definitions = own?.backend === 'ado' ? Object.values(own.fields ?? {}).flatMap((fields) => fields ?? []) : []
    for (const chosen of repoBoard(boards, repo).fields) {
      let at = columns.findIndex((column) => sameName(column.referenceName, chosen))
      if (at === -1) at = columns.push({ referenceName: chosen, name: null }) - 1
      if (columns[at]!.name !== null) continue
      const definition = definitions.find((field) => sameName(field.referenceName, chosen))
      if (definition && customFieldAccess(definition.referenceName, definition) !== 'never') {
        columns[at] = { referenceName: definition.referenceName, name: definition.name }
      }
    }
  }
  return columns.filter((column): column is CustomFieldColumn => column.name !== null)
}

/**
 * A Work Item's cell in the Custom field column `referenceName`: the field as its card
 * shows it, or null for a blank cell, when it is empty, its Repo didn't choose the field,
 * or its type lacks it.
 */
export function customFieldCell(item: WorkItem, referenceName: string, boards: BoardSettingsByRepo, sources: StateSources): ShownCustomField | null {
  const chosen = repoBoard(boards, item.repo).fields.filter((name) => sameName(name, referenceName))
  return shownCustomFields(chosen, item.customFields, fieldDefinitionsFor(sources, item.repo, item.type))[0] ?? null
}
