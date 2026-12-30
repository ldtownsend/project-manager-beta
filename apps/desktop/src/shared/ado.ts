// What the `az` CLI client (src/main/adoClient.ts) tells the window: the types
// that cross IPC for Board Settings, and that the sync engine shares.

/**
 * Why an `az` command failed. `signed-out` covers an expired login too: either
 * way the fix is to sign in. `conflict` is a write against a `rev` the Work
 * Item has moved past, `not-found` a Work Item that is gone or can't be read.
 */
export type AzErrorKind = 'az-missing' | 'extension-missing' | 'signed-out' | 'offline' | 'conflict' | 'not-found' | 'other'

/** A failure in plain, serialisable form. */
export interface AzProblem {
  kind: AzErrorKind
  message: string
}

/** What an IPC call to Azure DevOps answers. */
export type AdoResult<T> = { status: 'ok'; value: T } | ({ status: 'failed' } & AzProblem)

/** The per-machine check behind Board Settings' Azure CLI section. */
export interface AzHealth {
  /** Null when `az` isn't installed. */
  az: { version: string } | null
  /** The `azure-devops` extension; null when it isn't installed. */
  extension: { version: string } | null
  /**
   * `az account show`'s user; null when signed out. `expired` when that login can no longer get an Azure DevOps
   * token; false with a `problem` when that couldn't be checked.
   */
  account: { user: string; tenantId: string; expired: boolean } | null
  /** Why the check couldn't finish, when it couldn't. */
  problem: AzProblem | null
}

/** An Azure DevOps organization (`https://dev.azure.com/<org>`) and one of its projects: where a Repo's Work Items are. */
export interface AdoScope {
  org: string
  project: string
}

export interface AdoProject {
  id: string
  name: string
}

/** What the person types where to sign in: `az login --use-device-code`'s page and code. */
export interface AzDeviceCode {
  url: string
  code: string
}

/** How a sign-in ended. */
export type AzSignInOutcome = { status: 'signed-in' } | { status: 'cancelled' } | ({ status: 'failed' } & AzProblem)

/** A State of one work item type, as the project's process defines it; `done` is the `Completed` category (ADR 0009). */
export interface AdoState {
  name: string
  /** `Proposed`, `InProgress`, `Resolved`, `Completed` or `Removed`. */
  category: string
  done: boolean
}

/** A field in the organization's catalogue, `_apis/wit/fields`: the only place its data type and read-only flag are (spec §4). */
export interface AdoCatalogueField {
  referenceName: string
  name: string
  type: string
  readOnly: boolean
  isIdentity: boolean
  isPicklist: boolean
  picklistId: string | null
}

/** A field as one work item type has it, `workitemtypes/{type}/fields?$expand=allowedValues`. */
export interface AdoTypeField {
  referenceName: string
  name: string
  alwaysRequired: boolean
  /** As ADO answers it: a string, even for a number field. */
  defaultValue: string | null
  /** The built-in lists' values, as strings even for a number field (Priority's are `"1"`…`"4"`). */
  allowedValues: string[]
}

/** A picklist, `_apis/work/processes/lists/{id}`. Picklists belong to the organization. */
export interface AdoPicklist {
  id: string
  /** `String`, `Integer` or `Double`. */
  type: string
  items: (string | number)[]
  /** Whether a value outside `items` is allowed too. */
  isSuggested: boolean
}

/**
 * A field of one work item type, as the process cache keeps it beside the
 * type's States (spec §4, ADR 0016): the catalogue's facts, the type's, and a
 * picklist's items. Number fields' values are numbers.
 */
export interface AdoFieldDefinition {
  referenceName: string
  /** The display name. */
  name: string
  /**
   * The catalogue's data type: `string`, `integer`, `double`, `boolean`,
   * `dateTime`, `plainText`, `html`, `treePath`, `history`, `guid`,
   * `identity`, `picklistString`, `picklistInteger` or `picklistDouble`;
   * `unknown` when the catalogue doesn't have the field.
   */
  type: string
  /** Org-wide: no per-type read-only flag can be read. */
  readOnly: boolean
  isIdentity: boolean
  isPicklist: boolean
  picklistId: string | null
  alwaysRequired: boolean
  defaultValue: string | number | boolean | null
  /** A picklist's items, or a built-in list's values; empty when the field has no list. */
  allowedValues: (string | number)[]
  /** A picklist that takes values outside `allowedValues` too (the list's `isSuggested`). */
  suggested: boolean
}

/** A Work Item as Azure DevOps holds it. */
export interface AdoWorkItem {
  id: number
  rev: number
  /** By reference name, e.g. `System.Title`; a field with no value is absent. */
  fields: Record<string, unknown>
  /** The multiline fields held as Markdown; any other holds HTML. */
  markdownFields: string[]
  parentId: number | null
}

/** Field values to write, by reference name; null clears a field. */
export type AdoFieldValues = Record<string, string | number | boolean | null>

export interface AdoNewWorkItem {
  fields: AdoFieldValues
  /** The fields whose values are Markdown: by default the description, acceptance criteria and repro steps given. */
  markdown?: readonly string[]
  parentId?: number | null
}

export interface AdoWorkItemChange {
  fields: AdoFieldValues
  /**
   * The fields whose values are Markdown. None by default: a field once HTML
   * can be made Markdown but not back, so naming it is deliberate.
   */
  markdown?: readonly string[]
  /** The `rev` the change was made against; a Work Item past it is a `conflict`. */
  rev?: number
}

/** One configured Repo in this window. An empty repoKey is the Home repo. */
export interface SyncStatus {
  repoKey: string
  running: boolean
  lastPull?: string
  pullError?: string
  pending: number
  failures: { uid: string; title: string; reason: string }[]
}
