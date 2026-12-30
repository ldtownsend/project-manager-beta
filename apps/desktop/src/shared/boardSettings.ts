// Each Repo's Board settings, its `workItems.board` in `.project-manager.json`
// (docs/specs/board-settings-custom-fields.md, section 1): which States get a
// Column (its chosen Columns), and which Custom fields its cards and tables
// show. The file stays the one source (ADR 0005). Pure, so the main process
// and the renderer read it the same way.

import type { AdoFieldDefinition } from './ado'
import { customFieldAccess } from './customFields'
import { repoName } from './repoName'
import type { StateSources } from './workItems'
import { repoConfigOf } from './workItemsBackend'

/** One Repo's Board settings, as read. */
export interface BoardSettings {
  /** The chosen Columns' States, as written; null when the Repo hasn't chosen, which means every Column. `[]` chooses none. */
  columns: string[] | null
  /** The chosen Custom fields' reference names (`Custom.Risk`), in order; always empty for a Local Repo. */
  fields: string[]
}

/** By Repo name (`''` the home repo); a Repo with no `board` is absent (`repoBoard`). */
export type BoardSettingsByRepo = Record<string, BoardSettings>

/** What a Settings change writes: each key given replaces the file's, `columns: null` back to every Column; one not given is kept. */
export interface BoardSettingsChange {
  columns?: string[] | null
  fields?: string[]
}

export const DEFAULT_BOARD_SETTINGS: BoardSettings = { columns: null, fields: [] }

const objectOf = (value: unknown): Record<string, unknown> =>
  value && typeof value === 'object' && !Array.isArray(value) ? (value as Record<string, unknown>) : {}

const sameName = (a: string, b: string) => a.toLowerCase() === b.toLowerCase()

/** A list of names, trimmed, with blanks, non-strings and repeats (ignoring case) dropped; the first spelling and the order kept. */
export function boardNames(values: readonly unknown[]): string[] {
  const names: string[] = []
  for (const value of values) {
    const name = typeof value === 'string' ? value.trim() : ''
    if (name && !names.some((kept) => sameName(kept, name))) names.push(name)
  }
  return names
}

/** A `workItems` block's `board`, null when it has none; `fields` dropped for a Local Repo. */
function boardOf(block: unknown): BoardSettings | null {
  const own = objectOf(block)
  if (!Object.hasOwn(own, 'board')) return null
  const board = objectOf(own.board)
  const local = (repoConfigOf(own)?.backend ?? 'local') === 'local'
  return {
    columns: Array.isArray(board.columns) ? boardNames(board.columns) : null,
    fields: !local && Array.isArray(board.fields) ? boardNames(board.fields) : [],
  }
}

/** Every Repo's Board settings in a parsed `.project-manager.json`, the home repo's from the top-level `workItems`. */
export function boardSettingsOf(parsed: unknown): BoardSettingsByRepo {
  const file = objectOf(parsed)
  const boards = new Map<string, BoardSettings | null>([['', boardOf(file.workItems)]])
  for (const entry of Array.isArray(file.repos) ? file.repos : []) {
    // As for the Repos themselves: the first entry of a name is the one.
    const name = repoName(typeof entry === 'string' ? entry : objectOf(entry).name)
    if (name && !boards.has(name)) boards.set(name, boardOf(objectOf(entry).workItems))
  }
  return Object.fromEntries([...boards].filter((found): found is [string, BoardSettings] => found[1] !== null))
}

/** The Board settings of the Repo called `repo`: every Column and no Custom fields until it chooses. */
export const repoBoard = (boards: BoardSettingsByRepo, repo: string): BoardSettings =>
  Object.hasOwn(boards, repo) ? boards[repo]! : DEFAULT_BOARD_SETTINGS

/** `boards` with one Repo's Board settings changed as `withRepoBoard` writes them, so Settings can show a change before it is written. */
export function withBoardChange(boards: BoardSettingsByRepo, repo: string, change: BoardSettingsChange): BoardSettingsByRepo {
  const own = repoBoard(boards, repo)
  return {
    ...boards,
    [repo]: {
      columns: change.columns === undefined ? own.columns : change.columns && boardNames(change.columns),
      fields: change.fields === undefined ? own.fields : boardNames(change.fields),
    },
  }
}

/** Whether the Repo has chosen a Column for `state`, matched ignoring case; every State is chosen while it hasn't chosen. */
export const columnChosen = (board: BoardSettings, state: string): boolean =>
  board.columns === null || board.columns.some((name) => sameName(name, state))

/**
 * The States a Repo's Board settings may choose from: a Local Repo's are the
 * Workspace's, an ADO Repo's every type's States combined, in process order.
 * Null before an ADO Repo's process is cached, when no name counts as unknown.
 */
export function knownBoardStates(sources: StateSources, repo: string): string[] | null {
  const own = sources.repos[repo]
  if (own?.backend !== 'ado') return sources.workspace.map((state) => state.name)
  const cached = Object.values(own.process).filter((states) => states != null)
  if (cached.length === 0) return null
  return boardNames(cached.flatMap((states) => states.map((state) => state.name)))
}

/** The names a Repo's process has; null for one not cached yet. */
export interface KnownBoardNames {
  states: readonly string[] | null
  /** Reference names of the fields any of the Repo's types has. */
  fields: readonly string[] | null
}

/**
 * The names in a Repo's Board settings that no type in its cached process has,
 * for Settings to flag ("not in this Repo's process"). They stay in the file
 * untouched and are ignored on the Board. Before the process is cached, none is unknown.
 */
export function unknownBoardNames(board: BoardSettings, known: KnownBoardNames): { columns: string[]; fields: string[] } {
  const missing = (names: readonly string[] | null, among: readonly string[] | null) =>
    names === null || among === null ? [] : names.filter((name) => !among.some((other) => sameName(other, name)))
  return { columns: missing(board.columns, known.states), fields: missing(board.fields, known.fields) }
}

/**
 * A Repo's `columns` once Settings ticks or unticks the Column for `state`
 * (docs/specs/board-settings-custom-fields.md, section 2): the chosen States
 * of `known` in process order, then the names the process lacks, kept as
 * written. Always a list: unticking every State gives `[]` (none chosen), and
 * ticking every State a list naming each one, never back to every Column.
 */
export function columnsTicked(board: BoardSettings, known: readonly string[], state: string, ticked: boolean): string[] {
  const chosen = known.filter((name) => (sameName(name, state) ? ticked : columnChosen(board, name)))
  const unknown = (board.columns ?? []).filter((name) => !known.some((other) => sameName(other, name)))
  return [...chosen, ...unknown]
}

/** A Repo's `columns` with the one name taken out (a flagged unknown name Settings removes), the rest left as written. */
export const columnsWithout = (board: BoardSettings, name: string): string[] => (board.columns ?? []).filter((other) => !sameName(other, name))

/** One Repo's new `columns`, as a Column header's Hide or Keep writes it. */
export interface ColumnsChange {
  repo: string
  columns: string[]
}

/**
 * What a Column header's **Hide Column** (`keep` false) or **Keep Column** (`keep` true)
 * writes (docs/specs/board-settings-custom-fields.md, section 3): for each of `repos`
 * whose States (`known`, by Repo, null when not cached) have `state`, its `columns`
 * with the State taken out or put in, in process order. Hiding in a Repo with no list
 * writes every other State. A Repo it changes nothing for is left out.
 */
export function columnMenuChanges(
  boards: BoardSettingsByRepo,
  repos: readonly string[],
  known: (repo: string) => readonly string[] | null,
  state: string,
  keep: boolean,
): ColumnsChange[] {
  return repos.flatMap((repo) => {
    const states = known(repo)
    if (!states?.some((name) => sameName(name, state))) return []
    const board = repoBoard(boards, repo)
    if (columnChosen(board, state) === keep) return []
    return [{ repo, columns: columnsTicked(board, states, state, keep) }]
  })
}

/** The fields a Repo's Board settings may choose from (spec §2). */
export interface KnownBoardFields {
  /** The shown Custom fields, every type's combined by reference name, sorted by display name. */
  shown: AdoFieldDefinition[]
  /** Reference names of every field any of the Repo's types has, shown or not: what isn't among them is an unknown name. */
  all: string[]
}

/**
 * The Custom fields a Repo's Fields section offers (docs/specs/board-settings-custom-fields.md,
 * section 2): every type's cached definitions combined by reference name (the first
 * type's definition kept), less those `customFieldAccess` never shows. Null for a
 * Local Repo, and before an ADO Repo's definitions are cached, when no name counts as unknown.
 */
export function knownBoardFields(sources: StateSources, repo: string): KnownBoardFields | null {
  const own = sources.repos[repo]
  if (own?.backend !== 'ado') return null
  const types = Object.values(own.fields ?? {}).filter((fields) => fields != null)
  if (types.length === 0) return null
  const combined = new Map<string, AdoFieldDefinition>()
  for (const field of types.flat()) if (!combined.has(field.referenceName)) combined.set(field.referenceName, field)
  const shown = [...combined.values()]
    .filter((field) => customFieldAccess(field.referenceName, field) !== 'never')
    .sort((a, b) => a.name.localeCompare(b.name, undefined, { sensitivity: 'base' }) || a.referenceName.localeCompare(b.referenceName))
  return { shown, all: [...combined.keys()] }
}

/** The fields whose display name or reference name holds `query`, ignoring case; every field for a blank one. */
export function fieldsMatching<T extends Pick<AdoFieldDefinition, 'referenceName' | 'name'>>(fields: readonly T[], query: string): T[] {
  const needle = query.trim().toLowerCase()
  if (!needle) return [...fields]
  return fields.filter((field) => field.name.toLowerCase().includes(needle) || field.referenceName.toLowerCase().includes(needle))
}

/** One chosen name in the Fields section, as it shows. */
export interface ChosenFieldRow {
  /** As written in the file. */
  name: string
  /** Its shown field; null for a flagged name, or before the definitions are cached. */
  definition: AdoFieldDefinition | null
  /** `unknown`: no type in the cached process has it; `never`: one has it, but it is never shown, so it can't be chosen. */
  flag: 'unknown' | 'never' | null
}

/**
 * A Repo's chosen fields in order, each with its definition, or flagged when
 * the cached process lacks it (`unknown`, spec §1) or never shows it. Before
 * the definitions are cached (`known` null), nothing is flagged.
 */
export function chosenFieldRows(board: BoardSettings, known: KnownBoardFields | null): ChosenFieldRow[] {
  return board.fields.map((name) => {
    if (known === null) return { name, definition: null, flag: null }
    const definition = known.shown.find((field) => sameName(field.referenceName, name))
    if (definition) return { name, definition, flag: null }
    return { name, definition: null, flag: known.all.some((other) => sameName(other, name)) ? 'never' : 'unknown' }
  })
}

/** A Repo's `fields` with `name` added at the end; unchanged when it is already chosen, ignoring case. */
export const fieldsAdded = (board: BoardSettings, name: string): string[] =>
  board.fields.some((other) => sameName(other, name)) ? [...board.fields] : [...board.fields, name]

/** A Repo's `fields` with the one name taken out, ignoring case, the rest left as written. */
export const fieldsWithout = (board: BoardSettings, name: string): string[] => board.fields.filter((other) => !sameName(other, name))

/** A Repo's `fields` with `name` moved one place up (`-1`) or down (`1`); unchanged past either end. */
export function fieldsMoved(board: BoardSettings, name: string, by: -1 | 1): string[] {
  const fields = [...board.fields]
  const from = fields.findIndex((other) => sameName(other, name))
  const to = from + by
  if (from < 0 || to < 0 || to >= fields.length) return fields
  ;[fields[from], fields[to]] = [fields[to]!, fields[from]!]
  return fields
}
