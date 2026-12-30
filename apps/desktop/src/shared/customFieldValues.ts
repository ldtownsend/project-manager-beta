// How a Custom field's value reads where it is shown as text: a Board card's
// pill (docs/specs/board-settings-custom-fields.md, section 7), and the table
// cells and filter of sections 8 and 9, which read it the same way. Pure, with
// no clock: a date is the UTC day ADO stores, as Due date is.

import type { AdoFieldDefinition } from './ado'
import { formatDay } from './calendar'
import { customFieldAccess, customFieldKind, type CustomFieldKind } from './customFields'

/** A chosen Custom field with a value, as a Work Item shows it. */
export interface ShownCustomField {
  referenceName: string
  /** The display name. */
  name: string
  kind: CustomFieldKind
  /** The value as text (`customFieldText`), never empty. */
  text: string
}

const ENTITIES: Record<string, string> = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ' }

/** HTML as the text it shows: tags out, entities read, so a pill never shows markup. */
function htmlText(html: string): string {
  return html
    .replace(/<[^>]*>/g, ' ')
    .replace(/&(#x[0-9a-f]+|#\d+|[a-z]+);/gi, (entity, name: string) => {
      if (name[0] !== '#') return ENTITIES[name.toLowerCase()] ?? entity
      const code = name[1] === 'x' || name[1] === 'X' ? parseInt(name.slice(2), 16) : parseInt(name.slice(1), 10)
      return Number.isFinite(code) ? String.fromCodePoint(code) : entity
    })
}

/** An identity as its display name: ADO's object, or the older `Name <email>` string. */
function identityText(value: unknown): string {
  if (value && typeof value === 'object') {
    const { displayName, uniqueName } = value as { displayName?: unknown; uniqueName?: unknown }
    return typeof displayName === 'string' && displayName.trim() ? displayName : typeof uniqueName === 'string' ? uniqueName : ''
  }
  return typeof value === 'string' ? value.replace(/\s*<[^<>]*>\s*$/, '') : plain(value)
}

/** Any value as plain text: Yes/No for a boolean, the display name of an object that has one. */
function plain(value: unknown): string {
  if (typeof value === 'boolean') return value ? 'Yes' : 'No'
  if (typeof value === 'number') return Number.isFinite(value) ? String(value) : ''
  if (typeof value === 'string') return value
  if (value && typeof value === 'object') return identityText(value) || JSON.stringify(value)
  return ''
}

/**
 * A Custom field's value as one line of text, or null when it is empty. A
 * boolean reads Yes/No, a date its short day (`Jan 15`), a number as it is, a
 * picklist value plain, an identity its display name, a treePath its path,
 * plainText and html one line with html's tags taken out. A value that doesn't
 * fit its kind reads as plain text (spec section 10).
 */
export function customFieldText(value: unknown, kind: CustomFieldKind): string | null {
  if (value === null || value === undefined) return null
  let text: string
  switch (kind) {
    case 'dateTime': {
      const day = typeof value === 'string' ? /^\d{4}-\d{2}-\d{2}/.exec(value)?.[0] : undefined
      text = day ? formatDay(day, { month: 'short', day: 'numeric' }) : plain(value)
      break
    }
    case 'identity':
      text = identityText(value)
      break
    case 'html':
      text = typeof value === 'string' ? htmlText(value) : plain(value)
      break
    default:
      text = plain(value)
  }
  text = text.replace(/\s+/g, ' ').trim()
  return text === '' ? null : text
}

const sameName = (a: string, b: string) => a.toLowerCase() === b.toLowerCase()

/**
 * The `chosen` fields (a Repo's Board settings `fields`, in order) that a Work
 * Item shows, given its values and its type's definitions. A field the type
 * doesn't define, a never-shown one (spec section 4) and an empty one are left
 * out, so nothing shows before the definitions are cached.
 */
export function shownCustomFields(
  chosen: readonly string[],
  values: Readonly<Record<string, unknown>> | undefined,
  definitions: readonly AdoFieldDefinition[] | undefined,
): ShownCustomField[] {
  if (!values || !definitions) return []
  return chosen.flatMap((name) => {
    const definition = definitions.find((field) => sameName(field.referenceName, name))
    if (!definition || customFieldAccess(definition.referenceName, definition) === 'never') return []
    const kind = customFieldKind(definition)
    const text = customFieldText(values[definition.referenceName], kind)
    return text === null ? [] : [{ referenceName: definition.referenceName, name: definition.name, kind, text }]
  })
}

/** A shown field's tooltip: `<display name> (<reference name>): <full value>`. */
export const customFieldTooltip = (field: ShownCustomField): string => `${field.name} (${field.referenceName}): ${field.text}`
