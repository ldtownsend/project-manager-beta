// Which Custom fields are shown, and which of those can be edited (spec §4
// "Never shown", §5 "Kinds"). One answer for the Tab, Board settings, cards and
// tables, applied where values are shown, never when they are stored (ADR 0016).

import type { AdoFieldDefinition } from './ado'

/** How a field is handled: never shown, shown as plain text, or shown with a control. */
export type CustomFieldAccess = 'never' | 'read-only' | 'editable'

/** What a field holds, which decides its control (spec §5). */
export type CustomFieldKind =
  | 'string'
  | 'integer'
  | 'double'
  | 'picklist'
  | 'boolean'
  | 'dateTime'
  | 'plainText'
  | 'html'
  | 'identity'
  | 'treePath'
  | 'history'
  | 'other'

/**
 * The ADO fields the app models as Work Item properties of its own: never
 * Custom fields. `Effort` is Scrum's story points.
 */
export const MODELLED_ADO_FIELDS: ReadonlySet<string> = new Set([
  'System.Title',
  'System.State',
  'System.Tags',
  'System.Description',
  'Microsoft.VSTS.Common.Priority',
  'Microsoft.VSTS.Common.AcceptanceCriteria',
  'Microsoft.VSTS.TCM.ReproSteps',
  'Microsoft.VSTS.Scheduling.StoryPoints',
  'Microsoft.VSTS.Scheduling.Effort',
  'Microsoft.VSTS.Scheduling.DueDate',
  'Microsoft.VSTS.Scheduling.CompletedWork',
])

/** The Common fields ADO stamps as a Work Item moves through its States. */
const WORKFLOW_STAMPS = /^Microsoft\.VSTS\.Common\.((Activated|Resolved|Closed|StateChange)(By|Date)|ReviewedBy)$/
/** CMMI's meeting attendee and subject-matter-expert slots. */
const CMMI_SLOTS = /^Microsoft\.VSTS\.CMMI\.((Required|Optional|Actual)Attendee|SubjectMatterExpert)\d+$/

/**
 * The built-in never-shown list (spec §4), not configurable in v1: every
 * `System.*` field but `System.IterationPath`, the workflow stamps,
 * `ReviewedBy`, `WEF_*` (the Kanban column fields among them), and the CMMI
 * attendee and expert slots.
 */
export function isNeverShown(referenceName: string): boolean {
  if (referenceName.startsWith('System.')) return referenceName !== 'System.IterationPath'
  return referenceName.startsWith('WEF_') || WORKFLOW_STAMPS.test(referenceName) || CMMI_SLOTS.test(referenceName)
}

/** A field's kind, from the catalogue's data type and flags. */
export function customFieldKind(definition: Pick<AdoFieldDefinition, 'type' | 'isIdentity' | 'isPicklist'>): CustomFieldKind {
  const { type } = definition
  if (definition.isIdentity || type === 'identity') return 'identity'
  if (definition.isPicklist || type.startsWith('picklist')) return 'picklist'
  switch (type) {
    case 'string':
    case 'integer':
    case 'double':
    case 'boolean':
    case 'dateTime':
    case 'plainText':
    case 'html':
    case 'treePath':
    case 'history':
      return type
    default:
      return 'other'
  }
}

/** The kinds v1 edits; identity, treePath and anything else are shown as text (spec §5). */
const EDITABLE_KINDS: ReadonlySet<CustomFieldKind> = new Set(['string', 'integer', 'double', 'picklist', 'boolean', 'dateTime', 'plainText', 'html'])

/**
 * How a Custom field is handled. Never shown: a field the app models, one on
 * the never-shown list, a history field, or a value whose field the type
 * doesn't define (spec §10). Editable: its kind allows it and the catalogue
 * doesn't mark it read-only. Anything else is read-only.
 */
export function customFieldAccess(referenceName: string, definition: AdoFieldDefinition | undefined): CustomFieldAccess {
  if (!definition || MODELLED_ADO_FIELDS.has(referenceName) || isNeverShown(referenceName)) return 'never'
  const kind = customFieldKind(definition)
  if (kind === 'history') return 'never'
  return !definition.readOnly && EDITABLE_KINDS.has(kind) ? 'editable' : 'read-only'
}
