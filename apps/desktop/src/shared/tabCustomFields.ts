// A Work Item's short Custom fields in its Tab (docs/specs/board-settings-custom-fields.md,
// sections 5 and 6, ADO #697): which the frontmatter holds and how each value is
// written there, and the check that turns the frontmatter's dotted keys back into
// an edit. Long text (plainText, html) is a body section instead (ADO #698):
// `longTextSections` names them, and the check reads them with the keys.
// Pure, with no clock: a date is the UTC day ADO stores, as Due date is.

import type { AdoFieldDefinition } from './ado'
import { customFieldText } from './customFieldValues'
import { customFieldAccess, customFieldKind, isNeverShown, MODELLED_ADO_FIELDS, type CustomFieldKind } from './customFields'

/** A frontmatter key that names a Custom field: every ADO reference name has a dot, and no app key does. */
export const isCustomFieldKey = (key: string): boolean => key.includes('.')

/** A value as the frontmatter holds it: plain YAML, or null for an empty field. */
export type FrontMatterCustomValue = string | number | boolean | null

/** A Custom field as the Tab shows it. */
export interface TabCustomField {
  definition: AdoFieldDefinition
  kind: CustomFieldKind
  access: 'editable' | 'read-only'
  /** The value as the frontmatter writes it; null when empty. */
  value: FrontMatterCustomValue
  /**
   * Whether the value fits the field's kind. One that doesn't (the field was
   * retyped, spec section 10) is shown as plain text with no control.
   */
  fits: boolean
}

export const isLongText = (kind: CustomFieldKind) => kind === 'plainText' || kind === 'html'
const numericPicklist = (definition: AdoFieldDefinition) => definition.type === 'picklistInteger' || definition.type === 'picklistDouble'

/**
 * A stored value (as ADO returns it) as the frontmatter writes it, and whether
 * it fits its kind: a string, a number, `true`/`false`, a date as its UTC day
 * `2026-12-29`, an identity as its display name, a treePath as its path.
 */
export function frontMatterCustomValue(
  value: unknown,
  kind: CustomFieldKind,
  definition?: AdoFieldDefinition,
): { value: FrontMatterCustomValue; fits: boolean } {
  if (value === null || value === undefined || value === '') return { value: null, fits: true }
  const fits = (() => {
    switch (kind) {
      case 'string':
        return typeof value === 'string'
      case 'integer':
        return typeof value === 'number' && Number.isInteger(value)
      case 'double':
        return typeof value === 'number' && Number.isFinite(value)
      case 'boolean':
        return typeof value === 'boolean'
      case 'dateTime':
        return typeof value === 'string' && /^\d{4}-\d{2}-\d{2}/.test(value)
      case 'picklist':
        return definition && numericPicklist(definition) ? typeof value === 'number' : typeof value === 'string'
      default:
        return false
    }
  })()
  if (fits) return { value: kind === 'dateTime' ? (value as string).slice(0, 10) : (value as string | number | boolean), fits }
  // Read-only kinds, and a value that no longer fits its kind, as the one line of text a card shows.
  const text = customFieldText(value, kind === 'identity' || kind === 'treePath' ? kind : 'other')
  return { value: text, fits: kind === 'identity' || kind === 'treePath' || kind === 'other' }
}

const byName = (a: AdoFieldDefinition, b: AdoFieldDefinition) => a.name.localeCompare(b.name) || a.referenceName.localeCompare(b.referenceName)

/**
 * The short Custom fields a Work Item's Tab shows, sorted by display name:
 * every editable one, even when empty, so it can be set, and the read-only
 * ones that have a value (spec sections 5 and 6). None before the type's
 * definitions are cached.
 */
export function tabCustomFields(
  definitions: readonly AdoFieldDefinition[] | undefined,
  values: Readonly<Record<string, unknown>> | undefined,
): TabCustomField[] {
  if (!definitions) return []
  return [...definitions].sort(byName).flatMap((definition) => {
    const access = customFieldAccess(definition.referenceName, definition)
    const kind = customFieldKind(definition)
    if (access === 'never' || isLongText(kind)) return []
    const shown = frontMatterCustomValue(values?.[definition.referenceName], kind, definition)
    if (access === 'read-only' && shown.value === null) return []
    // A value that no longer fits its kind is plain text with no control, until a pull brings one that fits.
    return [{ definition, kind, access: shown.fits ? access : 'read-only', ...shown }]
  })
}

/** The body's own headings, which a long-text field's display name never takes (see `SECTION_HEADINGS` in workItems.ts). */
const BUILT_IN_HEADINGS = new Set(['description', 'acceptance criteria', 'repro steps'])

/** A long-text Custom field as a body section of the Tab (spec section 6 "Long text in the body", ADO #698). */
export interface LongTextSection {
  definition: AdoFieldDefinition
  kind: 'plainText' | 'html'
  access: 'editable' | 'read-only'
  /** `## <heading>`: the display name, or the reference name when that is a built-in heading. */
  heading: string
}

/**
 * A type's plainText and html Custom fields, as body sections after
 * Acceptance Criteria, sorted by display name as the panel is. A section is
 * known by its heading or its reference name. None before the type's
 * definitions are cached.
 */
export function longTextSections(definitions: readonly AdoFieldDefinition[] | undefined): LongTextSection[] {
  if (!definitions) return []
  return [...definitions].sort(byName).flatMap((definition) => {
    const access = customFieldAccess(definition.referenceName, definition)
    const kind = customFieldKind(definition)
    if (access === 'never' || (kind !== 'plainText' && kind !== 'html')) return []
    const heading = BUILT_IN_HEADINGS.has(definition.name.trim().toLowerCase()) ? definition.referenceName : definition.name.trim()
    return [{ definition, kind, access, heading }]
  })
}

/** A stored long-text value as its section holds it: trimmed, and empty for none. */
export const longTextValue = (value: unknown): string =>
  value === null || value === undefined ? '' : (typeof value === 'string' ? value : JSON.stringify(value)).trim()

const list = (values: readonly (string | number)[]) =>
  values.length === 1 ? String(values[0]) : `${values.slice(0, -1).join(', ')} or ${values[values.length - 1]}`

/** The longest string ADO's one-line text field takes. */
export const MAX_CUSTOM_STRING_LENGTH = 255

/** A frontmatter value as its field stores it, or why it doesn't fit the field's kind (spec section 5 "Bad values"). */
export function customFieldInput(
  raw: unknown,
  definition: AdoFieldDefinition,
): { value: string | number | boolean | null } | { problem: string } {
  if (raw === null || raw === undefined || raw === '') return { value: null }
  const { name } = definition
  const kind = customFieldKind(definition)
  const scalar = typeof raw === 'string' || typeof raw === 'number' || typeof raw === 'boolean'
  switch (kind) {
    case 'string':
      if (!scalar) return { problem: `${name} must be text.` }
      return String(raw).length > MAX_CUSTOM_STRING_LENGTH
        ? { problem: `${name} is longer than ${MAX_CUSTOM_STRING_LENGTH} characters.` }
        : { value: String(raw) }
    case 'integer':
      return typeof raw === 'number' && Number.isInteger(raw) ? { value: raw } : { problem: `${name} must be a whole number.` }
    case 'double':
      return typeof raw === 'number' && Number.isFinite(raw) ? { value: raw } : { problem: `${name} must be a number.` }
    case 'boolean':
      return typeof raw === 'boolean' ? { value: raw } : { problem: `${name} must be true or false.` }
    case 'dateTime':
      return isDay(raw) ? { value: raw } : { problem: `${name} must be a date, YYYY-MM-DD.` }
    case 'picklist': {
      const numeric = numericPicklist(definition)
      if (!scalar || (numeric && typeof raw !== 'number') || (definition.type === 'picklistInteger' && !Number.isInteger(raw))) {
        return { problem: `${name} must be ${definition.type === 'picklistInteger' ? 'a whole number' : numeric ? 'a number' : 'text'}.` }
      }
      // An item as the list holds it; a "suggested" list takes other values too.
      const item = definition.allowedValues.find((value) => String(value) === String(raw))
      if (item !== undefined) return { value: item }
      if (definition.suggested || definition.allowedValues.length === 0) return { value: numeric ? (raw as number) : String(raw) }
      return { problem: `${name} must be ${list(definition.allowedValues)}.` }
    }
    default:
      return { problem: `${name} is read-only.` }
  }
}

/** A calendar day `YYYY-MM-DD` that is a real date. */
function isDay(value: unknown): value is string {
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return false
  const [year, month, day] = value.split('-').map(Number) as [number, number, number]
  const date = new Date(Date.UTC(year, month - 1, day))
  return date.getUTCFullYear() === year && date.getUTCMonth() === month - 1 && date.getUTCDate() === day
}

export interface CustomFieldCheck {
  /** The stored values with the frontmatter's changes on them; a cleared field is left out. */
  customFields: Record<string, unknown>
  /** Values that don't fit their kind, and edits to read-only fields: the save is refused. */
  problems: string[]
  /** Dotted keys that are no Custom field of the type: dropped, and the rest of the save goes through. */
  warnings: string[]
}

/**
 * Reads a Work Item's dotted frontmatter keys, and its long-text sections,
 * against its stored values (spec section 6 "Saving"). A key whose value reads
 * as the stored one is no change, so a picklist value no longer in its list,
 * or one that no longer fits its kind, is never checked again unless it is
 * changed. A key set to nothing clears its field; a key left out changes
 * nothing. A section emptied or left out clears its field. Before the type's
 * definitions are cached (`definitions` undefined) every dotted key passes
 * through unchecked, and no section is read. `lenient`, for the text a Tab
 * opened with: a value that would be refused is taken as unchanged.
 */
export function checkCustomFields({
  data,
  type,
  definitions,
  sections,
  stored = {},
  lenient = false,
}: {
  /** The frontmatter as plain data. */
  data: Readonly<Record<string, unknown>>
  /** The text of each long-text field's body section, by reference name: empty when the body has none. */
  sections?: Readonly<Record<string, string>>
  type: string
  definitions: readonly AdoFieldDefinition[] | undefined
  stored?: Readonly<Record<string, unknown>>
  lenient?: boolean
}): CustomFieldCheck {
  const customFields: Record<string, unknown> = { ...stored }
  const problems: string[] = []
  const warnings: string[] = []
  const set = (ref: string, value: unknown) => {
    if (value === null || value === undefined || value === '') delete customFields[ref]
    else customFields[ref] = value
  }
  for (const [ref, raw] of Object.entries(data)) {
    if (!isCustomFieldKey(ref)) continue
    if (MODELLED_ADO_FIELDS.has(ref) || isNeverShown(ref)) {
      warnings.push(`${ref} isn't a Custom field.`)
      continue
    }
    if (!definitions) {
      // Unchecked until the definitions are cached; Azure DevOps checks it when it's pushed.
      const before = stored[ref] ?? null
      const value = raw === '' ? null : raw
      if (JSON.stringify(before) !== JSON.stringify(value)) set(ref, value)
      continue
    }
    const definition = definitions.find((field) => field.referenceName === ref)
    const kind = definition && customFieldKind(definition)
    if (!definition || !kind || customFieldAccess(ref, definition) === 'never') {
      warnings.push(`${ref} isn't a field on ${type}.`)
      continue
    }
    if (isLongText(kind)) {
      warnings.push(`${definition.name} (${ref}) is long text, which its body section holds.`)
      continue
    }
    const shown = frontMatterCustomValue(stored[ref], kind, definition)
    const value = raw === '' || raw === undefined ? null : raw
    if (value === shown.value) continue
    if (customFieldAccess(ref, definition) !== 'editable') {
      if (!lenient) problems.push(`${definition.name} is read-only.`)
      continue
    }
    const input = customFieldInput(value, definition)
    if ('problem' in input) {
      if (!lenient) problems.push(input.problem)
      continue
    }
    set(ref, input.value)
  }
  // Long text from the body's sections: an emptied or missing one clears its field (ADO #698).
  for (const { definition, access } of definitions ? longTextSections(definitions) : []) {
    const ref = definition.referenceName
    const value = sections?.[ref]
    if (value === undefined || value === longTextValue(stored[ref])) continue
    if (access !== 'editable') {
      if (!lenient) problems.push(`${definition.name} is read-only.`)
      continue
    }
    set(ref, value)
  }
  return { customFields, problems, warnings }
}

/**
 * The Custom fields that differ between two Work Items' stored values, as a
 * queued edit takes them: by reference name, null for one cleared. Undefined
 * when none do.
 */
export function customFieldChanges(
  before: Readonly<Record<string, unknown>> | undefined,
  after: Readonly<Record<string, unknown>> | undefined,
): Record<string, unknown> | undefined {
  const changes: Record<string, unknown> = {}
  for (const ref of new Set([...Object.keys(before ?? {}), ...Object.keys(after ?? {})])) {
    const value = after?.[ref] ?? null
    if (JSON.stringify(before?.[ref] ?? null) !== JSON.stringify(value)) changes[ref] = value
  }
  return Object.keys(changes).length ? changes : undefined
}
