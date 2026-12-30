// The Board as pure functions over checked Work Items: which Columns, which
// Work Items in each and in what order. No UI here, so the Board tab, its
// moves (#38) and anything else that ranks like the Board share one model.

import { activeFieldFilters, chosenFieldFilters, matchesFieldFilters, savedFieldFilters, type FieldFilters } from './boardFieldFilters'
import { columnChosen, repoBoard, type BoardSettingsByRepo } from './boardSettings'
import { addDays, localToday, type Day } from './calendar'
import { shownCustomFields, type ShownCustomField } from './customFieldValues'
import {
  asStateSources,
  DEFAULT_STATES,
  fieldDefinitionsFor,
  hasFamily,
  idFromFileName,
  parentLookup,
  QUEUES,
  statesFor,
  validItems,
  WORK_ITEM_TYPES,
  workItemRepoOf,
  type CheckedWorkItem,
  type Queue,
  type State,
  type StateSources,
  type WorkItem,
  type WorkItemType,
  type WorkspaceState,
} from './workItems'

/** The Board's levels, outermost first: an Epic box holds Features, a Feature box holds User Stories, Bugs and Issues. */
export const BOARD_LEVELS = ['Epics', 'Features', 'Stories'] as const
export type BoardLevel = (typeof BOARD_LEVELS)[number]

/** The types each level shows: Stories means User Stories, Bugs and Issues together. */
export const LEVEL_TYPES: Record<BoardLevel, readonly WorkItemType[]> = {
  Stories: ['User Story', 'Bug', 'Issue'],
  Features: ['Feature'],
  Epics: ['Epic'],
}

const levelOf = (type: WorkItemType): BoardLevel => BOARD_LEVELS.find((level) => LEVEL_TYPES[level].includes(type))!

/**
 * One Board tab's view, saved in its panel params so each tab keeps its own across restarts.
 * The Queue picks what the tab shows (Work Item 233): the Board itself shows only the Active
 * Queue, at the levels its type pills (`types`) choose, narrowed by `filter`; the Backlog and
 * the Archive are their own views.
 */
export interface BoardView {
  queue: Queue
  /** Active's type pills (#202); none on means every type. `boardLayout` says what they show. */
  types: WorkItemType[]
  /**
   * The Repo the tab is on (`''` the home repo), null for All Repos: one for the whole Board tab,
   * shared by Active, the Backlog and the Archive (#202). Saved, All Repos leaves the key out (`savedBoardView`).
   */
  repo: string | null
  filter: BoardFilter
  /**
   * The path of the Epic or Feature whose family the tab shows (#202, Work Item 247), in place
   * of its Queue's view; left out otherwise. Leaving the family view goes back to `queue` as it was.
   */
  family?: string
}

/** What else narrows the Active Board, behind its Filter button. Every part left out or empty means "any". */
export interface BoardFilter {
  /** Matches titles, ignoring case. */
  text: string
  /** Only the cards under this Work Item of the innermost box level, by its path (an ID is unique only within its Repo). */
  parent?: string
  /** Only Work Items carrying every one of these tags. */
  tags?: string[]
  /**
   * Only Work Items whose chosen Custom fields match, by reference name
   * (docs/specs/board-settings-custom-fields.md, section 9): any of a picklist's
   * values picked, Yes or No, or text a value contains (`matchesFieldFilters`).
   */
  fields?: FieldFilters
}

/** A tab opens on Active, every pill off: the Board is the Active Queue. */
export const DEFAULT_BOARD_VIEW: BoardView = { queue: 'Active', types: [], repo: null, filter: { text: '' } }

/**
 * What a set of type pills shows on Active (#202). The lowest level chosen is the cards, of the
 * chosen types at that level (User Story, Bug and Issue all being the Stories level). Every higher level
 * chosen is a box level, outermost first; a higher level not chosen draws no box, so its
 * children group under the next box level up. With no higher level chosen, every higher level
 * boxes, as the old level switch did. No pill on means every type.
 */
export interface BoardLayout {
  cards: BoardLevel
  cardTypes: WorkItemType[]
  boxes: BoardLevel[]
}

export function boardLayout(types: readonly WorkItemType[]): BoardLayout {
  const levels = BOARD_LEVELS.filter((level) => types.some((type) => levelOf(type) === level))
  const cards = levels.at(-1) ?? 'Stories'
  const chosen = LEVEL_TYPES[cards].filter((type) => types.includes(type))
  const above = BOARD_LEVELS.slice(0, BOARD_LEVELS.indexOf(cards))
  const boxed = above.filter((level) => levels.includes(level))
  return { cards, cardTypes: chosen.length > 0 ? chosen : [...LEVEL_TYPES[cards]], boxes: boxed.length > 0 ? boxed : above }
}

/** The level of the boxes the cards sit directly in, which the Parent filter chooses from; null when no box is drawn. */
export function parentLevel(types: readonly WorkItemType[]): BoardLevel | null {
  return boardLayout(types).boxes.at(-1) ?? null
}

/** The view with these pills on. A Parent filter whose box level is no longer the innermost is dropped; text and tags stay. */
export function withTypes(view: BoardView, types: WorkItemType[]): BoardView {
  if (view.filter.parent === undefined || parentLevel(types) === parentLevel(view.types)) return { ...view, types }
  const { parent: _, ...filter } = view.filter
  return { ...view, types, filter }
}

/** A Work Item as the Board shows it. */
export interface BoardWorkItem {
  item: WorkItem
  parentTitle?: string
  /** Features and Epics only: how many of their children are in a done State, of all of them. */
  children?: { done: number; total: number }
  /** Its due date as a badge, when it has one. */
  due?: DueBadge
  /** Its Repo's chosen Custom fields that have a value, in order (spec section 7); absent when none has. */
  fields?: ShownCustomField[]
}

/** How a due date reads on the Board: past and not done, within two days, later, or done. */
export type DueTone = 'overdue' | 'soon' | 'later' | 'done'

export interface DueBadge {
  day: Day
  tone: DueTone
}

/** Due within this many days of today (today included) reads as soon. */
export const DUE_SOON_DAYS = 2

/** The badge for a Work Item's due date on `today`, or undefined without one. */
export function dueBadge(item: WorkItem, today: Day): DueBadge | undefined {
  if (!item.due) return undefined
  const tone: DueTone =
    item.done ? 'done' : item.due < today ? 'overdue' : item.due <= addDays(today, DUE_SOON_DAYS) ? 'soon' : 'later'
  return { day: item.due, tone }
}

/**
 * An Epic or Feature drawn once on the Board, inside its Repo's band, as a box
 * from the first Column holding one of its descendants to the last, the
 * Columns between covered too. At the Stories level an Epic box holds Feature
 * boxes and a Feature box holds its User Stories, Bugs and Issues, each in the Column for
 * its own State; at the Features level an Epic box holds its Features. The
 * box for Work Items with no Parent at this level (`parent` null) is the
 * band's Unparented row: it spans every Column and comes last.
 */
export interface BoardBox {
  parent: WorkItem | null
  /** The first and last Column covered, as indexes into the Board's `columns`. */
  from: number
  to: number
  /** Which row of its container the box sits on, from 0; boxes on one row cover disjoint Columns. */
  row: number
  /** The boxes inside, by row then Column; empty in a box that holds Work Items. */
  boxes: BoardBox[]
  /** How many rows `boxes` take, so `cells` sit on the next. */
  rows: number
  /** The Work Items sitting directly in the box, one list per Column, under any boxes. */
  cells: BoardWorkItem[][]
}

/**
 * One Repo's Work Items as a horizontal band across the Columns: the
 * Epic or Feature boxes in rows, then the Unparented row, or at the Epics
 * level the Epics themselves in `cells`. Bands come in Repo order, home first.
 */
export interface BoardBand {
  /** `''` for the home repo. */
  repo: string
  boxes: BoardBox[]
  rows: number
  cells: BoardWorkItem[][]
}

/** One Column per State the cards may be in: the Workspace's, or an ADO process's (`boardColumnStates`). */
export interface BoardColumn {
  /** The State that lands in it. */
  name: State
  done: boolean
  /**
   * Whether a Repo shown has chosen it (docs/specs/board-settings-custom-fields.md, section 3); one
   * that isn't shows only while it holds a card the view shows, and its header says so.
   */
  chosen: boolean
  /** Every Work Item in the Column, top to bottom as the bands show them: what moves and the keyboard walk. */
  workItems: BoardWorkItem[]
}

export interface Board {
  /** The Repos holding Work Items, home first, then by name. */
  repos: string[]
  columns: BoardColumn[]
  /** One band per Repo with something to show, in `repos` order; a lone empty home band when there is nothing, so the + is there. */
  bands: BoardBand[]
}

/**
 * A view as a layout saves it, All Repos leaving `repo` out, or as an older one may have: a level
 * instead of pills, and the Repos and types in the filter.
 */
type SavedFilter = { text?: unknown; parent?: unknown; tags?: unknown; fields?: unknown; repos?: unknown; types?: unknown }
export type SavedBoardView = Omit<Partial<BoardView>, 'filter' | 'repo'> & { repo?: string; level?: unknown; filter?: SavedFilter }

const isType = (type: unknown): type is WorkItemType => WORK_ITEM_TYPES.includes(type as WorkItemType)
const isStringList = (list: unknown): list is string[] => Array.isArray(list) && list.every((entry) => typeof entry === 'string')

/**
 * A saved view, filled out with defaults: params from an older or damaged layout still give a working Board.
 * Given the Board settings (`boards`), a field filter no Repo chooses any more is dropped (spec section 9).
 */
export function boardView(saved: SavedBoardView | undefined, boards?: BoardSettingsByRepo | null): BoardView {
  // A view saved before Work Item 233 has no Queue, and opens on Active; its "Show older" is dropped.
  const queue = saved?.queue && QUEUES.includes(saved.queue) ? saved.queue : DEFAULT_BOARD_VIEW.queue
  const old: SavedFilter = saved?.filter ?? {}
  // Before #202 a level chose the cards and the filter's types narrowed the Stories level: both become pills.
  const level = BOARD_LEVELS.find((l) => l === saved?.level)
  const oldTypes = Array.isArray(old.types) ? old.types.filter(isType) : []
  const fromLevel = level === undefined ? oldTypes : oldTypes.some((type) => levelOf(type) === level) ? oldTypes : [...LEVEL_TYPES[level]]
  const types = Array.isArray(saved?.types) ? [...new Set(saved.types.filter(isType))] : fromLevel
  // One Repo for the tab; an old list of one Repo opens on it, and any other list on All Repos.
  const repo = typeof saved?.repo === 'string' ? saved.repo : isStringList(old.repos) && old.repos.length === 1 ? old.repos[0]! : null
  // An older layout saved the Parent as a number: it is dropped, as is any other damage.
  const filter: BoardFilter = { text: typeof old.text === 'string' ? old.text : '' }
  if (typeof old.parent === 'string') filter.parent = old.parent
  if (isStringList(old.tags)) filter.tags = old.tags
  const fields = savedFieldFilters(old.fields)
  if (fields) filter.fields = fields
  const family = typeof saved?.family === 'string' ? { family: saved.family } : {}
  return { queue, types, repo, filter: boards ? chosenFieldFilters(filter, boards) : filter, ...family }
}

/** A view as its panel's params save it: All Repos leaves `repo` out, as the saved format always has. */
export function savedBoardView({ repo, ...view }: BoardView): SavedBoardView {
  return repo === null ? view : { ...view, repo }
}

/** How many Work Items each Queue holds, at every level, and how many of the Backlog's are in a done State, for the Queue switch. */
export type QueueCounts = Record<Queue, number> & { doneInBacklog: number }

export function queueCounts(checked: readonly CheckedWorkItem[]): QueueCounts {
  const counts: QueueCounts = { Backlog: 0, Active: 0, Archive: 0, doneInBacklog: 0 }
  for (const c of checked) {
    if (c.status !== 'valid') continue
    counts[c.item.queue]++
    if (c.item.queue === 'Backlog' && c.item.done) counts.doneInBacklog++
  }
  return counts
}

/** How many parts of a filter are narrowing the Board, for the filter menu's badge: each field filter on counts as one. */
export function activeFilters(filter: BoardFilter): number {
  return [filter.parent !== undefined, (filter.tags?.length ?? 0) > 0].filter(Boolean).length + activeFieldFilters(filter.fields)
}

/** Every tag on a Work Item of the types the pills show as cards, sorted, for the filter menu. */
export function boardTags(checked: readonly CheckedWorkItem[], types: readonly WorkItemType[]): string[] {
  const cardTypes = boardLayout(types).cardTypes
  const tags = new Set<string>()
  for (const c of checked) {
    if (c.status === 'valid' && cardTypes.includes(c.item.type)) c.item.tags.forEach((tag) => tags.add(tag))
  }
  return [...tags].sort((a, b) => a.localeCompare(b))
}

/** Repos in Board order: the home repo (`''`) first, then by name. */
export function byRepo(a: string, b: string): number {
  return a === b ? 0 : a === '' ? -1 : b === '' ? 1 : a.localeCompare(b)
}

/** Ranked Work Items first, by `rank`; then unranked ones, by ID. */
export function byRank(a: WorkItem, b: WorkItem): number {
  if (a.rank !== undefined && b.rank !== undefined) return a.rank - b.rank || a.id - b.id
  if (a.rank !== undefined) return -1
  if (b.rank !== undefined) return 1
  return a.id - b.id
}

/**
 * The Repo a Board tab's view is on (#202): its saved `repo` while that Repo
 * holds Work Items (`repos`), else null for All Repos. A remembered Repo that
 * has gone, or the other Repo when only one holds Work Items and the dropdown
 * is hidden, shows everything; the view keeps it, so it comes back with its Repo.
 */
export function boardRepo(repo: string | null, repos: readonly string[]): string | null {
  return repo !== null && repos.includes(repo) ? repo : null
}

/**
 * The States the Board has a Column for: every one a card of `types` in `repos` may be in, in an
 * order that keeps each list's own. Where two lists put a pair of States the other way round, the
 * one listed first (by Repo, then type) wins; States no list orders go as first listed. A State is
 * done here only when every list that has it says so, which is what an empty Column shows.
 */
export function boardColumnStates(sources: StateSources, repos: readonly string[], types: readonly WorkItemType[]): WorkspaceState[] {
  const lists = repos.flatMap((repo) => types.map((type) => statesFor(sources, repo, type)))
  const merged = new Map<string, WorkspaceState>() // in the order first listed
  for (const { name, done } of lists.flat()) merged.set(name, { name, done: done && (merged.get(name)?.done ?? true) })
  // Each State's later ones, by any chain of the lists' orders so far.
  const after = new Map([...merged.keys()].map((name) => [name, new Set<string>()]))
  for (const list of lists) {
    for (const [i, { name: earlier }] of list.entries()) {
      for (const { name: later } of list.slice(i + 1)) {
        if (after.get(later)!.has(earlier)) continue // an earlier list has them the other way round
        for (const [name, following] of after) {
          if (name !== earlier && !following.has(earlier)) continue
          for (const next of [later, ...after.get(later)!]) following.add(next)
        }
      }
    }
  }
  const left = [...merged.values()]
  const ordered: WorkspaceState[] = []
  while (left.length > 0) {
    const first = left.findIndex(({ name }) => !left.some((other) => after.get(other.name)!.has(name)))
    ordered.push(...left.splice(first, 1))
  }
  return ordered
}

/**
 * The Active Board for a view: the Work Items whose Queue is Active (Work Item 233), whatever the
 * view's Queue, in one Column per State (`boardColumnStates`, over `states`: a States source, or
 * the Workspace's list, the default one if not given). A Parent is looked up in every Queue, so its box draws around its Active children
 * wherever it sits itself.
 */
export function arrangeBoard(
  checked: readonly CheckedWorkItem[],
  view: BoardView,
  now: Date,
  states: readonly WorkspaceState[] | StateSources = DEFAULT_STATES,
  boards: BoardSettingsByRepo = {},
): Board {
  const sources = asStateSources(states)
  const valid = validItems(checked)
  const parentOfItem = parentLookup(valid)
  const layout = boardLayout(view.types)
  const types = layout.cardTypes
  const { filter } = view
  const text = filter.text.trim().toLowerCase()
  const wantedTags = filter.tags ?? []
  // A card's ancestor at a box level, found by type: User Stories in Epic boxes skip their Features,
  // and an Issue may sit directly under an Epic.
  const ancestorOf = (item: WorkItem, level: BoardLevel): WorkItem | null => {
    let ancestor = parentOfItem(item)
    while (ancestor && !LEVEL_TYPES[level].includes(ancestor.type)) ancestor = parentOfItem(ancestor)
    return ancestor ?? null
  }
  // The Parent filter names a path; its Repo and ID still match after a title change renames the file.
  const parentRepo = filter.parent !== undefined ? workItemRepoOf(filter.parent) : null
  const parentId = filter.parent !== undefined ? idFromFileName(filter.parent) : null
  // The Parent filter names a Work Item of the innermost box level, so it matches the cards in that box.
  const inner = layout.boxes.at(-1)
  const matchesParent = (item: WorkItem) => inner !== undefined && ancestorOf(item, inner)?.id === parentId

  const repos = [...new Set(valid.map((item) => item.repo))].sort(byRepo)
  const repo = boardRepo(view.repo, repos)
  const shown = valid.filter(
    (item) =>
      item.queue === 'Active' &&
      types.includes(item.type) &&
      (text === '' || item.title.toLowerCase().includes(text)) &&
      (filter.parent === undefined || (item.repo === parentRepo && matchesParent(item))) &&
      (repo === null || item.repo === repo) &&
      wantedTags.every((tag) => item.tags.includes(tag)) &&
      matchesFieldFilters(item, filter.fields, sources),
  )

  const today = localToday(now)
  const toBoard = (item: WorkItem): BoardWorkItem => {
    const parentTitle = parentOfItem(item)?.title
    const due = dueBadge(item, today)
    const fields = shownCustomFields(repoBoard(boards, item.repo).fields, item.customFields, fieldDefinitionsFor(sources, item.repo, item.type))
    const entry: BoardWorkItem = {
      item,
      ...(parentTitle !== undefined ? { parentTitle } : {}),
      ...(due ? { due } : {}),
      ...(fields.length > 0 ? { fields } : {}),
    }
    if (hasFamily(item.type)) {
      const children = valid.filter((child) => child.repo === item.repo && child.parent === item.id)
      entry.children = { done: children.filter((child) => child.done).length, total: children.length }
    }
    return entry
  }

  const columnRepos = repo !== null ? [repo] : repos.length > 0 ? repos : ['']
  const listed = boardColumnStates(sources, columnRepos, types)
  // Chosen Columns (spec section 3): a State a Repo shown has chosen, among its own States, or one a card shown is in.
  const chosen = (name: State) =>
    columnRepos.some(
      (r) => types.some((type) => statesFor(sources, r, type).some((state) => state.name === name)) && columnChosen(repoBoard(boards, r), name),
    )
  const occupied = new Set(shown.map((item) => item.state))
  const columnStates = listed.filter(({ name }) => chosen(name) || occupied.has(name)).map((state) => ({ ...state, chosen: chosen(state.name) }))
  // Nothing chosen and nothing on show: the first State keeps a Column, so the Board is still drawn.
  if (columnStates.length === 0 && listed.length > 0) columnStates.push({ ...listed[0]!, chosen: true })
  // A State no list has (an ADO process not cached yet) still gets a Column, so its card isn't lost.
  for (const item of shown) {
    if (!columnStates.some((state) => state.name === item.state)) columnStates.push({ name: item.state, done: item.done, chosen: true })
  }
  // With no States to show at all, the Workspace's keep the Board drawn.
  if (columnStates.length === 0) columnStates.push(...sources.workspace.map((state) => ({ ...state, chosen: true })))
  const columnOf = (item: WorkItem) => columnStates.findIndex((state) => state.name === item.state)
  const count = columnStates.length

  // Each Repo's band: its shown Work Items, placed by Column. Done ones stay until they're moved out of Active by hand.
  const bands: BoardBand[] = []
  for (const bandRepo of repos) {
    const mine = shown.filter((item) => item.repo === bandRepo).sort(byRank)
    if (mine.length === 0) continue
    const { boxes, rows, cells } = layoutBoxes(mine.map(toBoard), layout.boxes, ancestorOf, columnOf, count)
    bands.push({ repo: bandRepo, boxes, rows, cells })
  }
  if (bands.length === 0) {
    // Nothing to show: one empty band, so the Board still has its +. In the one filtered Repo, else home.
    bands.push({ repo: repo ?? '', boxes: [], rows: 0, cells: emptyCells(count) })
  }

  const columns = columnStates.map(({ name, done, chosen }, index): BoardColumn => {
    const workItems = bands.flatMap((band) => columnOfBand(band, index))
    // The ✓ answers for the cards shown: a name can be done for one type or Repo and not another.
    return { name, done: workItems.length > 0 ? workItems.every((card) => card.item.done) : done, chosen, workItems }
  })

  return { repos, columns, bands }
}

const emptyCells = (count: number): BoardWorkItem[][] => Array.from({ length: count }, () => [])

/**
 * Lays out cards under their ancestors at each box level of `levels`,
 * outermost first: one box per ancestor, spanning the Columns its cards land
 * in, packed into rows in the ancestors' Board order (rank, then ID) so boxes
 * in different Columns share a row; and the cards with no ancestor at this
 * level in the Unparented box last. With no box level left, or already `inside`
 * a box, those go in `cells`: an Issue directly under an Epic sits in its box
 * beside the Feature boxes, and Features with no Epic are boxes in the
 * Unparented row, where User Stories with no Feature sit in their Columns.
 */
function layoutBoxes(
  entries: BoardWorkItem[],
  levels: readonly BoardLevel[],
  ancestorOf: (item: WorkItem, level: BoardLevel) => WorkItem | null,
  columnOf: (item: WorkItem) => number,
  count: number,
  inside = false,
): { boxes: BoardBox[]; rows: number; cells: BoardWorkItem[][] } {
  const cells = emptyCells(count)
  const [level, ...within] = levels
  if (level === undefined) {
    for (const entry of entries) cells[columnOf(entry.item)]!.push(entry)
    return { boxes: [], rows: 0, cells }
  }
  const byAncestor = new Map<WorkItem | null, BoardWorkItem[]>()
  for (const entry of entries) {
    const ancestor = ancestorOf(entry.item, level)
    byAncestor.set(ancestor, [...(byAncestor.get(ancestor) ?? []), entry])
  }
  const parents = [...byAncestor.keys()].filter((parent): parent is WorkItem => parent !== null).sort(byRank)

  // First fit: each box takes the first row where no box already covers one of its Columns.
  const taken: boolean[][] = []
  const boxes = parents.map((parent): BoardBox => {
    const members = byAncestor.get(parent)!
    const inner = layoutBoxes(members, within, ancestorOf, columnOf, count, true)
    const columns = members.map((entry) => columnOf(entry.item))
    const from = Math.min(...columns)
    const to = Math.max(...columns)
    let row = taken.findIndex((used) => used.slice(from, to + 1).every((u) => !u))
    if (row === -1) row = taken.push(Array.from({ length: count }, () => false)) - 1
    for (let c = from; c <= to; c++) taken[row]![c] = true
    return { parent, from, to, row, ...inner }
  })
  const orphans = byAncestor.get(null)
  if (orphans && inside) {
    for (const entry of orphans) cells[columnOf(entry.item)]!.push(entry)
  } else if (orphans) {
    const inner = layoutBoxes(orphans, within, ancestorOf, columnOf, count, true)
    boxes.push({ parent: null, from: 0, to: count - 1, row: taken.length, ...inner })
  }
  return { boxes, rows: taken.length + (orphans && !inside ? 1 : 0), cells }
}

/** A band's Work Items in Column `index`, top to bottom: each box covering it in row order (boxes within first, then its cells), then the band's own. */
function columnOfBand(band: Pick<BoardBand, 'boxes' | 'cells'>, index: number): BoardWorkItem[] {
  const inBoxes = [...band.boxes]
    .filter((box) => box.from <= index && index <= box.to)
    .sort((a, b) => a.row - b.row)
    .flatMap((box) => columnOfBand(box, index))
  return [...inBoxes, ...band.cells[index]!]
}
