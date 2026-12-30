// Filtering the Active Board by a chosen Custom field
// (docs/specs/board-settings-custom-fields.md, section 9): which rows the
// Filter menu offers, what each matches, and which saved ones still apply.
// Pure, so the Board's model and its menu share one answer. A value reads as
// it does on a card (`customFieldText`), so an identity matches on its display name.

import type { AdoFieldDefinition } from './ado'
import type { BoardFilter } from './board'
import { repoBoard, type BoardSettingsByRepo } from './boardSettings'
import { customFieldAccess, customFieldKind, type CustomFieldKind } from './customFields'
import { customFieldText } from './customFieldValues'
import { fieldDefinitionsFor, WORK_ITEM_TYPES, type StateSources, type WorkItem } from './workItems'

/** One field's filter: the picklist values picked (any of them), Yes or No, or the text a value contains. */
export type FieldFilterValue = string[] | boolean | string

/** The field filters on, by reference name. */
export type FieldFilters = Record<string, FieldFilterValue>

/** The control a field's row has: a multi-select, Any / Yes / No, or a "contains" text box. */
export type FieldFilterControl = 'picklist' | 'boolean' | 'contains'

/** A row of the Filter menu, for one chosen field. */
export interface FieldFilterRow {
  referenceName: string
  /** The display name. */
  name: string
  control: FieldFilterControl
  /** A picklist's items as text, then any value picked that the list no longer has; empty for the other controls. */
  items: string[]
}

const sameName = (a: string, b: string) => a.toLowerCase() === b.toLowerCase()

/** The control for a kind; null for one v1 doesn't filter by (numbers, dates and long text). */
export function fieldFilterControl(kind: CustomFieldKind): FieldFilterControl | null {
  switch (kind) {
    case 'picklist':
      return 'picklist'
    case 'boolean':
      return 'boolean'
    case 'string':
    case 'identity':
    case 'treePath':
      return 'contains'
    default:
      return null
  }
}

/** Whether a field filter narrows anything: a value picked, Yes or No, or text that isn't blank. */
export function fieldFilterOn(value: FieldFilterValue | undefined): boolean {
  if (Array.isArray(value)) return value.length > 0
  if (typeof value === 'string') return value.trim() !== ''
  return typeof value === 'boolean'
}

/** How many field filters are on, for the Filter button's badge. */
export const activeFieldFilters = (fields: FieldFilters | undefined): number => Object.values(fields ?? {}).filter(fieldFilterOn).length

const definitionIn = (definitions: readonly AdoFieldDefinition[] | undefined, name: string) =>
  definitions?.find((field) => sameName(field.referenceName, name))

/**
 * Whether a Work Item passes every field filter that is on. A Work Item whose
 * type lacks the field (or whose definitions aren't cached yet), or whose value
 * is empty, is hidden while that field's filter is on.
 */
export function matchesFieldFilters(item: WorkItem, fields: FieldFilters | undefined, sources: StateSources): boolean {
  const on = Object.entries(fields ?? {}).filter(([, value]) => fieldFilterOn(value))
  if (on.length === 0) return true
  const definitions = fieldDefinitionsFor(sources, item.repo, item.type)
  return on.every(([name, wanted]) => {
    const definition = definitionIn(definitions, name)
    if (!definition) return false
    const value = item.customFields?.[definition.referenceName]
    const text = customFieldText(value, customFieldKind(definition))
    if (text === null) return false
    if (typeof wanted === 'boolean') return value === wanted
    if (Array.isArray(wanted)) return wanted.includes(text)
    return text.toLowerCase().includes(wanted.trim().toLowerCase())
  })
}

/** One field's filter in `fields`, by reference name ignoring case. */
export function fieldFilterOf(fields: FieldFilters | undefined, referenceName: string): FieldFilterValue | undefined {
  const found = Object.keys(fields ?? {}).find((name) => sameName(name, referenceName))
  return found === undefined ? undefined : fields![found]
}

/** `filter` with one field's filter set, or taken out when it is off (`fields` left out when none is left). */
export function withFieldFilter(filter: BoardFilter, referenceName: string, value: FieldFilterValue | undefined): BoardFilter {
  const { fields: old, ...rest } = filter
  const fields = Object.fromEntries(Object.entries(old ?? {}).filter(([name]) => !sameName(name, referenceName)))
  // A contains box keeps what is typed, even blank spaces, so typing is never undone; only an empty box is taken out.
  if (value !== undefined && (typeof value === 'string' ? value !== '' : fieldFilterOn(value))) fields[referenceName] = value
  return Object.keys(fields).length > 0 ? { ...rest, fields } : rest
}

/** The field filters in a saved view: each a list of strings, a boolean, or text; anything else is dropped. */
export function savedFieldFilters(saved: unknown): FieldFilters | undefined {
  if (!saved || typeof saved !== 'object' || Array.isArray(saved)) return undefined
  const fields: FieldFilters = {}
  for (const [name, value] of Object.entries(saved)) {
    const kept =
      typeof value === 'boolean' || (typeof value === 'string' && value !== '')
        ? value
        : Array.isArray(value) && value.length > 0 && value.every((entry) => typeof entry === 'string')
          ? (value as string[])
          : undefined
    if (kept !== undefined) fields[name] = kept
  }
  return Object.keys(fields).length > 0 ? fields : undefined
}

/**
 * `filter` with every field filter dropped that no Repo chooses in its Board
 * settings any more (matched ignoring case); the same filter when none is.
 */
export function chosenFieldFilters(filter: BoardFilter, boards: BoardSettingsByRepo): BoardFilter {
  if (!filter.fields) return filter
  const chosen = Object.values(boards).flatMap((board) => board.fields)
  const kept = Object.entries(filter.fields).filter(([name]) => chosen.some((other) => sameName(other, name)))
  if (kept.length === Object.keys(filter.fields).length) return filter
  const { fields: _, ...rest } = filter
  return kept.length > 0 ? { ...rest, fields: Object.fromEntries(kept) } : rest
}

/** Every cached definition of a field among `repos`' types, in Repo then type order. */
function definitionsOf(sources: StateSources, repos: readonly string[], name: string): AdoFieldDefinition[] {
  return repos.flatMap((repo) => WORK_ITEM_TYPES.flatMap((type) => definitionIn(fieldDefinitionsFor(sources, repo, type), name) ?? []))
}

/**
 * The Filter menu's field rows for the Repos shown (`repos`, in Board order):
 * each Repo's chosen `fields` in its order, the first Repo's then the others',
 * one row per reference name, for a field shown on cards whose kind v1 filters
 * by. A field filter that is on keeps its row after those, and its picked
 * values their items, so it can always be turned off. A picklist's items are
 * every shown Repo's list combined.
 */
export function boardFilterRows(
  sources: StateSources,
  boards: BoardSettingsByRepo,
  repos: readonly string[],
  filter: BoardFilter,
): FieldFilterRow[] {
  const everyRepo = [...new Set([...repos, ...Object.keys(sources.repos)])]
  const rows: FieldFilterRow[] = []
  const add = (name: string, among: readonly string[]) => {
    if (rows.some((row) => sameName(row.referenceName, name))) return
    const definitions = definitionsOf(sources, among, name)
    const first = definitions[0]
    if (!first || customFieldAccess(first.referenceName, first) === 'never') return
    const kind = customFieldKind(first)
    const control = fieldFilterControl(kind)
    if (!control) return
    const items = control === 'picklist' ? definitions.flatMap((field) => field.allowedValues.flatMap((value) => customFieldText(value, kind) ?? [])) : []
    rows.push({ referenceName: first.referenceName, name: first.name, control, items: [...new Set(items)] })
  }
  for (const repo of repos) for (const name of repoBoard(boards, repo).fields) add(name, repos)
  for (const [name, value] of Object.entries(filter.fields ?? {})) if (fieldFilterOn(value)) add(name, everyRepo)
  for (const row of rows) {
    const picked = fieldFilterOf(filter.fields, row.referenceName)
    if (row.control === 'picklist' && Array.isArray(picked)) row.items.push(...picked.filter((value) => !row.items.includes(value)))
  }
  return rows
}
