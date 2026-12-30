// The Work Item model: its Markdown text (as tabs edit it, and as the legacy
// `work-items/*.md` files had it), its rules and the check, as pure functions
// over text. No Node, Electron or UI here, so the main process, the renderer
// and the app plugin's tool and hook (#46) all run the same code.

import { isMap, parseDocument, stringify } from 'yaml'
import type { AdoFieldDefinition, AdoState } from './ado'
import { checkCustomFields, longTextSections, longTextValue, tabCustomFields, type LongTextSection } from './tabCustomFields'

/**
 * The folder that holds Work Items, flat: re-parenting never moves a file. The
 * Workspace root has one, and so may each Repo (Epic 55): `<repo>/work-items/`.
 */
export const WORK_ITEMS_FOLDER = 'work-items'

/** A Repo's `work-items/` folder, Workspace-relative; `''` is the home repo, the Workspace root. */
export function workItemsFolderOf(repo: string): string {
  return repo ? `${repo}/${WORK_ITEMS_FOLDER}` : WORK_ITEMS_FOLDER
}

/**
 * The Repo a Work Item path sits in by its place: `''` for `work-items/x.md`,
 * `alpha` for `alpha/work-items/x.md`, null for any other path. Pure, so it
 * doesn't know whether `alpha` is a Repo: `classify` asks that.
 */
export function workItemRepoOf(path: string): string | null {
  const parts = path.split('/')
  if (!parts[parts.length - 1]!.toLowerCase().endsWith('.md')) return null
  if (parts.length === 2 && parts[0] === WORK_ITEMS_FOLDER) return ''
  if (parts.length === 3 && parts[1] === WORK_ITEMS_FOLDER && parts[0] !== '' && parts[0] !== '.' && parts[0] !== '..') return parts[0]!
  return null
}

export const WORK_ITEM_TYPES = ['Epic', 'Feature', 'User Story', 'Bug', 'Issue'] as const
export type WorkItemType = (typeof WORK_ITEM_TYPES)[number]

/**
 * One of a Workspace's States (Work Item 226): its name, as a Work Item's
 * `state` holds it, and whether it counts as finished. The Workspace's
 * `.project-manager.json` lists them, in order, under `states`.
 */
export interface WorkspaceState {
  name: string
  done: boolean
}

/** A State's name: any name the Workspace lists. */
export type State = string

/** The States of a Workspace whose `.project-manager.json` sets none, or sets a list that breaks the rules. */
export const DEFAULT_STATES: readonly WorkspaceState[] = [
  { name: 'Open', done: false },
  { name: 'In-Progress', done: false },
  { name: 'Closed', done: true },
]

/** The States a Workspace uses, and why its own `states` was set aside for the default (null when it wasn't). */
export interface WorkspaceStates {
  states: WorkspaceState[]
  problem: string | null
}

/**
 * A `.project-manager.json`'s `states` value as the Workspace's States: an
 * ordered list of `{ "name", "done" }` with unique names (ignoring case), none
 * empty, at least one State and at least one done. Absent means the default;
 * anything that breaks the rules falls back to it, with the reason.
 */
export function workspaceStatesOf(value: unknown): WorkspaceStates {
  const fallback = (reason: string): WorkspaceStates => ({
    states: DEFAULT_STATES.map((state) => ({ ...state })),
    problem: `The Workspace's states can't be used, so the default States (${list(DEFAULT_STATES.map((s) => s.name))}) are: ${reason}.`,
  })
  if (value === undefined || value === null) return { states: DEFAULT_STATES.map((state) => ({ ...state })), problem: null }
  if (!Array.isArray(value)) return fallback('it must be a list of { "name", "done" }')
  if (value.length === 0) return fallback('it lists no States, and there must be at least one')
  const states: WorkspaceState[] = []
  for (const entry of value) {
    if (!entry || typeof entry !== 'object' || Array.isArray(entry)) return fallback('each State must be { "name", "done" }')
    const { name, done } = entry as { name?: unknown; done?: unknown }
    if (typeof name !== 'string' || name.trim() === '') return fallback('a State has no name')
    if (done !== undefined && typeof done !== 'boolean') return fallback(`"${name.trim()}"'s done must be true or false`)
    const clean = name.trim()
    if (states.some((state) => state.name.toLowerCase() === clean.toLowerCase())) return fallback(`two States are named "${clean}" (names ignore case)`)
    states.push({ name: clean, done: done === true })
  }
  if (!states.some((state) => state.done)) return fallback('no State is done, and at least one must be')
  return { states, problem: null }
}

/** Whether `state` is one of the Workspace's done States: what every "is this finished?" reads (Work Item 227). */
export function isDoneState(states: readonly WorkspaceState[], state: State): boolean {
  return states.some((s) => s.name === state && s.done)
}

// ---------------------------------------------------------------------------
// Where States come from (ADR 0009): a Local Repo's are the Workspace's
// `states`; an ADO-backed Repo's are its project's process, per Work Item type.

/**
 * Each Work Item type's States in an ADO process, as `ado_process_cache` keeps them: a type not
 * cached yet is left out, and one the project has no Work Items of is null.
 */
export type AdoProcessStates = Partial<Record<WorkItemType, readonly AdoState[] | null>>

/** Each Work Item type's field definitions in an ADO process, beside its States (ADR 0016); a type not cached yet is left out. */
export type AdoProcessFields = Partial<Record<WorkItemType, readonly AdoFieldDefinition[]>>

/**
 * One Repo's effective backend, with the cached process of an ADO-backed one:
 * its States, and the field definitions the window shows Custom fields by.
 */
export type RepoStates = { backend: 'local' } | { backend: 'ado'; process: AdoProcessStates; fields?: AdoProcessFields }

/** What every Repo's States are read from. Plain data, so it crosses to the window. */
export interface StateSources {
  /** The Workspace's `states`. */
  workspace: readonly WorkspaceState[]
  /** By Repo (`''` the home repo); one left out is Local. */
  repos: Readonly<Record<string, RepoStates>>
}

export function stateSources(workspace: readonly WorkspaceState[], repos: StateSources['repos'] = {}): StateSources {
  return { workspace, repos }
}

/** The States a Work Item of `type` in `repo` may be in, in order; none for an ADO type with none cached (`stateBlock`). */
export function statesFor(sources: StateSources, repo: string, type: WorkItemType): readonly WorkspaceState[] {
  const own = sources.repos[repo]
  if (own?.backend !== 'ado') return sources.workspace
  return (own.process[type] ?? []).map(({ name, done }) => ({ name, done }))
}

/** The cached field definitions of `type` in `repo`; undefined for a Local Repo, or before they are cached. */
export function fieldDefinitionsFor(sources: StateSources, repo: string, type: WorkItemType): readonly AdoFieldDefinition[] | undefined {
  const own = sources.repos[repo]
  return own?.backend === 'ado' ? own.fields?.[type] : undefined
}

/** Whether this Work Item may be moved to `state`: one of its Repo's States for its type. */
export function canBeIn(sources: StateSources, item: Pick<WorkItemFields, 'type'> & { repo: string }, state: State): boolean {
  return statesFor(sources, item.repo, item.type).some((s) => s.name === state)
}

/**
 * Why no Work Item of `type` in `repo` can be created or change State, or null when one can. An
 * ADO type needs its States cached: without them a State would be a guess its process may refuse.
 */
export function stateBlock(sources: StateSources, repo: string, type: WorkItemType): string | null {
  const own = sources.repos[repo]
  if (own?.backend !== 'ado') return null
  const cached = own.process[type]
  if (cached === null) return `This Azure DevOps project has no ${type} Work Items.`
  return cached?.length ? null : `${type} States haven’t loaded from Azure DevOps yet.`
}

/** Why a move to `state` is refused for this Work Item. */
export function stateRefusal(sources: StateSources, item: Pick<WorkItemFields, 'id' | 'type'> & { repo: string }, state: State): string {
  const blocked = stateBlock(sources, item.repo, item.type)
  if (blocked) return blocked
  const whose = sources.repos[item.repo]?.backend === 'ado' ? `#${item.id}'s States` : "the Workspace's States"
  return `"${state}" isn't one of ${whose}`
}

/** A States source as given, or the one where every Repo is Local and has these `states`. */
export function asStateSources(states: readonly WorkspaceState[] | StateSources): StateSources {
  return 'workspace' in states ? states : stateSources(states)
}

/**
 * Which view a Work Item lives in (Work Item 230): the Backlog, where ideas are
 * dumped and prepared, Active, or the Archive, for finished work. Set by hand,
 * never derived from State, and never cascading from a Parent to its children.
 */
export const QUEUES = ['Backlog', 'Active', 'Archive'] as const
export type Queue = (typeof QUEUES)[number]

/** The Queue a file with no `queue` reads as, and the one a new Work Item starts in. */
export const DEFAULT_QUEUE: Queue = 'Backlog'

/**
 * The Queue a Work Item newly pulled from Azure DevOps starts in (ADR 0009):
 * done goes to the Archive; in an `InProgress` State, or assigned to the current
 * user, to Active; otherwise the Backlog. Only on the first pull: after that
 * the Queue is the user's.
 */
export function defaultQueue({ done, stateCategory, assignedToCurrentUser }: { done: boolean; stateCategory: string; assignedToCurrentUser: boolean }): Queue {
  if (done) return 'Archive'
  return stateCategory === 'InProgress' || assignedToCurrentUser ? 'Active' : DEFAULT_QUEUE
}

/** The types a Work Item's Parent may have; none for an Epic, which has no Parent. */
export const PARENT_TYPES: Record<WorkItemType, readonly WorkItemType[]> = {
  Epic: [],
  Feature: ['Epic'],
  'User Story': ['Feature'],
  Bug: ['Feature'],
  Issue: ['Epic', 'Feature'],
}

/**
 * The State a Work Item's State picker shows for the file's `state` text: the
 * first State when it has none, as the check reads it, and otherwise the
 * file's own value, with `allowed` false when the Workspace has no such State,
 * so the picker shows it as it is instead of a State the file doesn't hold.
 */
export function pickerState(states: readonly WorkspaceState[], state: string): { value: string; allowed: boolean } {
  const value = state === '' ? (states[0]?.name ?? '') : state
  return { value, allowed: states.some((s) => s.name === value) }
}

/** The priorities a Work Item may have, 1 the highest. */
export const PRIORITIES = [1, 2, 3, 4] as const

export const MAX_TITLE_LENGTH = 255
const MAX_SLUG_LENGTH = 60

/** The `##` sections of a Work Item's body. Repro Steps is a Bug's only. */
export interface WorkItemSections {
  description: string
  acceptanceCriteria: string
  reproSteps?: string
}

/** A Work Item's fields as its frontmatter holds them. */
export interface WorkItemFields {
  id: number
  type: WorkItemType
  title: string
  state: State
  /** Which view it lives in; Backlog when the file has none. */
  queue: Queue
  /** 1 (highest) to 4. */
  priority?: number
  /** User Stories and Bugs only. */
  storyPoints?: number
  tags: string[]
  /** The Parent's ID. */
  parent?: number
  /** The day it must be done by, `YYYY-MM-DD` (Work Item 43). ADO's DueDate, if a sync arrives. */
  due?: string
  /** The day, or local date and time `YYYY-MM-DDTHH:MM`, set aside to work on it. */
  scheduled?: string
  /** Time spent: whole minutes worked on it (Work Item 205). ADO's CompletedWork, in hours, if a sync arrives. */
  timeSpent?: number
  /** The external calendar event it was put on, through Claude (Work Item 54). */
  calendar?: CalendarLink
  /** ISO 8601 times, set by the app when it saves. */
  created?: string
  updated?: string
  /** Order within a Board Column; local only, never synced to ADO. */
  rank?: number
}

/** The calendars Claude can put a Work Item on: through the Google Calendar connector or a Microsoft MCP server. */
export const CALENDAR_PROVIDERS = ['google', 'microsoft'] as const
export type CalendarProvider = (typeof CALENDAR_PROVIDERS)[number]

export const CALENDAR_PROVIDER_LABEL: Record<CalendarProvider, string> = { google: 'Google Calendar', microsoft: 'Outlook' }

/** A Work Item's `calendar:`: the event it was put on, and where to see it on the web. */
export interface CalendarLink {
  provider: CalendarProvider
  calendarId: string
  eventId: string
  url?: string
}

/** A `calendar:` value as a link, or undefined when it isn't one. */
export function calendarLinkOf(value: unknown): CalendarLink | undefined {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) return undefined
  const { provider, calendarId, eventId, url } = value as Record<string, unknown>
  const text = (v: unknown): v is string => typeof v === 'string' && v.trim() !== ''
  if (!CALENDAR_PROVIDERS.includes(provider as CalendarProvider) || !text(calendarId) || !text(eventId)) return undefined
  if (url !== undefined && !(typeof url === 'string' && /^https?:\/\//.test(url))) return undefined
  return { provider: provider as CalendarProvider, calendarId, eventId, ...(url !== undefined ? { url } : {}) }
}

export interface WorkItem extends WorkItemFields {
  uid?: string
  /** Which multiline fields hold HTML: its sections by name, and html Custom fields by reference name (ADO #698). */
  bodyFormat?: Partial<Record<keyof WorkItemSections, 'Markdown' | 'HTML'>> & { [ref: string]: 'Markdown' | 'HTML' | undefined }
  /** Workspace-relative path with `/`, an address and not a file: a Work Item's identity, as its ID is unique only within its Repo. */
  path: string
  /** The Repo it belongs to; `''` for the home repo. */
  repo: string
  /** Whether its State is one of the Workspace's done States: never overdue, and counted as done. */
  done: boolean
  sections: WorkItemSections
  /** Its page in Azure DevOps, for a Work Item synced from there. */
  webUrl?: string
  /**
   * An ADO Work Item's Custom fields (ADR 0016): every unmodelled field, by
   * reference name, as ADO returns it. Absent when it has none, and for a Local one.
   */
  customFields?: Readonly<Record<string, unknown>>
}

/** A Work Item as the database lists it: always one that passes the check. */
export type ValidWorkItem = Extract<CheckedWorkItem, { status: 'valid' }>

/** A Work Item's text after the check: a Work Item, or the reasons it isn't one. */
export type CheckedWorkItem =
  | {
      status: 'valid'
      path: string
      repo: string
      item: WorkItem
      /** What the check dropped and let the rest through without: a dotted key that is no Custom field of the type (ADO #697). */
      warnings?: string[]
    }
  | {
      status: 'invalid'
      path: string
      /** The Repo whose `work-items/` holds it; `''` for the home repo. */
      repo: string
      /** Why, one sentence each. An invalid one is never stored. */
      problems: string[]
      /** What could be read, for labelling it. */
      id?: number
      title?: string
    }

/** A Work Item's Markdown text and its path: what the check reads. */
export interface WorkItemSource {
  path: string
  text: string
  /**
   * An ADO Work Item's stored Custom field values, which its text's dotted
   * keys are checked against: only what differs is an edit (ADO #697).
   */
  customFields?: Readonly<Record<string, unknown>>
}

/** The key a Work Item is looked up by: an ID is unique only within its Repo, and a Parent is always in the same Repo. */
export function workItemKey(repo: string, id: number): string {
  return `${repo}\0${id}`
}

/** Finds a Work Item's Parent among `items`, in the Work Item's own Repo (an ID is unique only within its Repo); undefined for none. */
export function parentLookup(items: readonly WorkItem[]): (item: WorkItem) => WorkItem | undefined {
  const byKey = new Map(items.map((item) => [workItemKey(item.repo, item.id), item]))
  return (item) => (item.parent === undefined ? undefined : byKey.get(workItemKey(item.repo, item.parent)))
}

/** Whether a Work Item of this type can have children, and so a family (#202): Epics and Features. */
export function hasFamily(type: WorkItemType): boolean {
  return type === 'Epic' || type === 'Feature'
}

/** The valid Work Items of a check, in its order. */
export function validItems(checked: readonly CheckedWorkItem[]): WorkItem[] {
  return checked.flatMap((c) => (c.status === 'valid' ? [c.item] : []))
}

// ---------------------------------------------------------------------------
// File names

/** `a–z0–9-` only, at most 60 characters; letters lose their accents rather than vanish. */
export function slugify(title: string): string {
  const slug = title
    .normalize('NFKD')
    .replace(/[̀-ͯ]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, MAX_SLUG_LENGTH)
    .replace(/-+$/, '')
  return slug || 'untitled'
}

/**
 * The title a Work Item's tab takes from its H1 (Work Item 26): one line,
 * trimmed, at most `MAX_TITLE_LENGTH` characters. Blank keeps `previous`,
 * since an empty title can't be saved.
 */
export function titleFromHeading(text: string, previous: string): string {
  const title = text.replace(/\s+/g, ' ').trim().slice(0, MAX_TITLE_LENGTH).trimEnd()
  return title === '' ? previous : title
}

/** `<id>-<slug>.md`, inside the Repo's `work-items/` (the home repo's by default). */
export function workItemPath(id: number, title: string, repo = ''): string {
  return `${workItemsFolderOf(repo)}/${id}-${slugify(title)}.md`
}

/** The ID a file name starts with (`42-…`), which is how Work Items are looked up; null if none. */
export function idFromFileName(name: string): number | null {
  const match = /^(-?\d+)-/.exec(name.split('/').pop() ?? name)
  return match ? Number(match[1]) : null
}

// ---------------------------------------------------------------------------
// Frontmatter as text

interface Split {
  /** The YAML between the fences, each line ending in `\n`. */
  yaml: string
  body: string
  newline: string
}

function splitFrontMatter(text: string): Split | null {
  const newline = text.startsWith('---\r\n') ? '\r\n' : '\n'
  if (!text.startsWith(`---${newline}`)) return null
  const lines = text.split(newline)
  const end = lines.indexOf('---', 1)
  if (end === -1) return null
  const yaml = lines.slice(1, end).map((line) => `${line}${newline}`).join('')
  return { yaml, body: lines.slice(end + 1).join(newline), newline }
}

/** A value as one line of YAML, quoted only when it must be. */
function yamlValue(value: unknown): string {
  if (Array.isArray(value)) return `[${value.map(yamlValue).join(', ')}]`
  // A map goes on its key's line, in flow style: `calendar: { provider: google, … }`.
  if (typeof value === 'object' && value !== null) return stringify(value, { collectionStyle: 'flow', lineWidth: 0 }).trimEnd()
  return stringify(value, { lineWidth: 0 }).trimEnd()
}

/**
 * Sets (or with `undefined`, removes; with `null`, empties) top-level frontmatter keys by editing
 * only their lines, so every other key, comment and blank line stays exactly
 * as it was. New keys go at the end. The text must have frontmatter.
 */
export function setFields(text: string, patch: Record<string, unknown>): string {
  const split = splitFrontMatter(text)
  if (!split) throw new Error('The file has no frontmatter')
  const { newline } = split
  let lines = split.yaml === '' ? [] : split.yaml.slice(0, -newline.length).split(newline)
  for (const [key, value] of Object.entries(patch)) {
    const start = lines.findIndex((line) => line.startsWith(`${key}:`))
    let end = start + 1
    // A key's value may continue on indented lines (a block list, say).
    if (start !== -1) while (end < lines.length && /^[ \t-]/.test(lines[end]!) && lines[end]!.trim() !== '') end++
    const replacement = value === undefined ? [] : value === null ? [`${key}:`] : [`${key}: ${yamlValue(value)}`]
    lines = start === -1 ? [...lines, ...replacement] : [...lines.slice(0, start), ...replacement, ...lines.slice(end)]
  }
  return ['---', ...lines, '---'].join(newline) + newline + split.body
}

/**
 * `setFields` over frontmatter YAML without its `---` fences, as the editor
 * holds it: a Work Item tab's field pickers change only the keys they set.
 */
export function setFrontMatterFields(yaml: string, patch: Record<string, unknown>): string {
  // Fenced with the YAML's own line ending, so CRLF YAML stays CRLF.
  const newline = yaml.includes('\r\n') ? '\r\n' : '\n'
  const open = `---${newline}`
  const close = `${newline}---${newline}`
  const text = setFields(`${open}${yaml}${close}`, patch)
  return text.slice(open.length, -close.length)
}

/** Whether a type has story points: User Stories and Bugs only. */
export function hasStoryPoints(type: WorkItemType): boolean {
  return type === 'User Story' || type === 'Bug'
}

/** A tag the check accepts: not blank, and without "," or ";". */
export function isTag(tag: string): boolean {
  return tag.trim() !== '' && !/[,;]/.test(tag)
}

/** The valid Work Items a Work Item of `type` in `repo` may have as its Parent: in the same Repo, or in any when `repo` isn't given. */
export function parentChoices(checked: readonly CheckedWorkItem[], type: WorkItemType, repo?: string): WorkItem[] {
  const wanted = PARENT_TYPES[type]
  return checked.flatMap((c) => (c.status === 'valid' && wanted.includes(c.item.type) && (repo === undefined || c.repo === repo) ? [c.item] : []))
}

/** A calendar day as Work Items write it: `YYYY-MM-DD`, and a real date. */
export function isCalendarDay(value: unknown): value is string {
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return false
  const [year, month, day] = value.split('-').map(Number) as [number, number, number]
  const date = new Date(Date.UTC(year, month - 1, day))
  return date.getUTCFullYear() === year && date.getUTCMonth() === month - 1 && date.getUTCDate() === day
}

/** A `scheduled` value: a calendar day, or one with a local time `THH:MM` (seconds allowed) and no zone. */
export function isScheduledAt(value: unknown): value is string {
  if (typeof value !== 'string') return false
  const [day, time, ...rest] = value.split('T')
  if (rest.length > 0 || !isCalendarDay(day)) return false
  if (time === undefined) return true
  const match = /^(\d{2}):(\d{2})(?::(\d{2}))?$/.exec(time)
  return match !== null && Number(match[1]) < 24 && Number(match[2]) < 60 && Number(match[3] ?? 0) < 60
}

/** A top-level frontmatter value as plain data; undefined when it's absent or the frontmatter can't be read. */
export function frontMatterValue(text: string, key: string): unknown {
  const split = splitFrontMatter(text)
  if (!split) return undefined
  const doc = parseDocument(split.yaml, { schema: 'core' })
  if (doc.errors.length > 0 || !isMap(doc.contents)) return undefined
  return (doc.toJSON() as Record<string, unknown>)[key]
}

// ---------------------------------------------------------------------------
// Body sections

const SECTION_HEADINGS: Record<string, keyof WorkItemSections> = {
  description: 'description',
  'acceptance criteria': 'acceptanceCriteria',
  'repro steps': 'reproSteps',
}

/**
 * Splits the body at its `##` headings: the built-in sections, and the
 * type's long-text Custom fields (`longText`, ADO #698), each known by its
 * heading or its reference name. Text under any other heading, or none, stays
 * in Description.
 */
function splitBody(body: string, type: string | undefined, longText: readonly LongTextSection[]) {
  const parts = new Map<string, string[]>([['description', []], ['acceptanceCriteria', []], ['reproSteps', []]])
  const custom = new Map<string, string>()
  for (const { definition, heading } of longText) {
    parts.set(definition.referenceName, [])
    custom.set(heading.toLowerCase(), definition.referenceName)
    custom.set(definition.referenceName.toLowerCase(), definition.referenceName)
  }
  let current = 'description'
  let fence: string | null = null
  for (const line of body.split(/\r?\n/)) {
    const fenceMatch = /^\s*(```|~~~)/.exec(line)
    if (fenceMatch) fence = fence === null ? fenceMatch[1]! : fence === fenceMatch[1] ? null : fence
    const heading = fence === null ? /^##\s+(.+?)\s*#*\s*$/.exec(line) : null
    const name = heading?.[1]!.toLowerCase()
    const builtIn = name === undefined ? undefined : SECTION_HEADINGS[name]
    const known = builtIn && (builtIn !== 'reproSteps' || type === 'Bug') ? builtIn : name === undefined ? undefined : custom.get(name)
    if (known) {
      current = known
      continue
    }
    if (heading) current = 'description'
    parts.get(current)!.push(line)
  }
  const text = (key: string) => parts.get(key)!.join('\n').trim()
  const sections: WorkItemSections = { description: text('description'), acceptanceCriteria: text('acceptanceCriteria') }
  if (type === 'Bug') sections.reproSteps = text('reproSteps')
  const customSections = Object.fromEntries(longText.map(({ definition }) => [definition.referenceName, text(definition.referenceName)]))
  return { sections, custom: customSections }
}

/**
 * Splits the body at its `##` headings. Text under any other heading, or none,
 * stays in Description. Given the type's long-text Custom fields, their
 * sections are theirs, not Description's (ADO #698).
 */
export function parseSections(body: string, type?: string, longText: readonly LongTextSection[] = []): WorkItemSections {
  return splitBody(body, type, longText).sections
}

/** The text of each long-text Custom field's section, by reference name: empty for one the body hasn't (ADO #698). */
export function customSectionsOf(body: string, type: string | undefined, longText: readonly LongTextSection[]): Record<string, string> {
  return splitBody(body, type, longText).custom
}

/** The sections of a Work Item's full text (frontmatter stripped), as the check parses them. */
export function sectionsOf(text: string, type?: string, longText: readonly LongTextSection[] = []): WorkItemSections {
  const split = splitFrontMatter(text)
  return parseSections(split ? split.body : text, type, longText)
}

/** The text of each long-text Custom field's section in a Work Item's full text (ADO #698). */
export function customSectionsOfText(text: string, type: string | undefined, longText: readonly LongTextSection[]): Record<string, string> {
  const split = splitFrontMatter(text)
  return customSectionsOf(split ? split.body : text, type, longText)
}

/**
 * The sections as a body, in their usual order: an empty one too when
 * `emptySections`, and Description, always first. Then the long-text Custom
 * fields that have text, in `custom`'s order (ADO #698).
 */
function renderSections(
  type: WorkItemType,
  sections: Partial<WorkItemSections>,
  emptySections: boolean,
  custom: readonly { heading: string; text: string }[] = [],
): string {
  const block = (heading: string, text = '') =>
    text.trim() ? `## ${heading}\n\n${text.trim()}\n\n` : emptySections ? `## ${heading}\n\n` : ''
  return [
    // The body always opens with its Description heading, as every Work Item file did.
    block('Description', sections.description) || '## Description\n\n',
    type === 'Bug' ? block('Repro Steps', sections.reproSteps) : '',
    block('Acceptance Criteria', sections.acceptanceCriteria),
    ...custom.map(({ heading, text }) => (text.trim() ? `## ${heading}\n\n${text.trim()}\n\n` : '')),
  ]
    .join('')
    .trimEnd()
}

/**
 * `text`, a Work Item as read back, with the body of `saved`, the text its
 * tab last saved, when the two bodies have the same sections. The store keeps
 * a Work Item's sections, not its text (ADO #573), and gives them back
 * trimmed and without the empty ones, so the tab's own save comes back with
 * a new paragraph or a heading just typed gone; taken as a change on disk,
 * that would pull them from under the caret. The frontmatter is `text`'s.
 * `longText`: the type's long-text Custom field sections, whose order and
 * empty headings the store doesn't keep either (ADO #698).
 */
export function withSavedBody(text: string, saved: string, longText: readonly LongTextSection[] = []): string {
  const split = splitFrontMatter(text)
  const from = splitFrontMatter(saved)
  if (!split || !from || split.body === from.body) return text
  const type = frontMatterValue(text, 'type')
  const kind = typeof type === 'string' ? type : undefined
  const same = JSON.stringify(splitBody(split.body, kind, longText)) === JSON.stringify(splitBody(from.body, kind, longText))
  return same ? `${text.slice(0, text.length - split.body.length)}${from.body}` : text
}

/**
 * The text of a Work Item file: frontmatter in the usual key order, then its
 * sections. A new file has every section's heading to fill in; a stored Work
 * Item's text (ADO #573) leaves out the empty ones, bar Description, as its
 * file would have had them: `{ emptySections: false }`. With its type's
 * `fieldDefinitions`, an ADO Work Item's short Custom fields follow the
 * built-in keys (ADO #697), and its long-text ones are sections after
 * Acceptance Criteria (ADO #698), their values as Markdown.
 */
export function newWorkItemText(
  fields: WorkItemFields & Pick<WorkItem, 'customFields'>,
  sections: Partial<WorkItemSections> = {},
  { emptySections = true, fieldDefinitions }: { emptySections?: boolean; fieldDefinitions?: readonly AdoFieldDefinition[] } = {},
): string {
  const ordered: Record<string, unknown> = {
    id: fields.id,
    type: fields.type,
    title: fields.title,
    state: fields.state,
    queue: fields.queue,
    priority: fields.priority,
    storyPoints: fields.storyPoints,
    tags: fields.tags.length > 0 ? fields.tags : undefined,
    parent: fields.parent,
    due: fields.due,
    scheduled: fields.scheduled,
    timeSpent: fields.timeSpent,
    calendar: fields.calendar,
    created: fields.created,
    updated: fields.updated,
    rank: fields.rank,
  }
  const yaml = Object.entries(ordered)
    .filter(([, value]) => value !== undefined)
    .map(([key, value]) => `${key}: ${yamlValue(value)}\n`)
    .join('')
  // Its short Custom fields after the built-in keys, by display name; an empty one as `Custom.Risk:` (ADO #697).
  const custom = tabCustomFields(fieldDefinitions, fields.customFields)
    .map(({ definition, value }) => (value === null ? `${definition.referenceName}:\n` : `${definition.referenceName}: ${yamlValue(value)}\n`))
    .join('')
  // Its long text as sections, by display name; an empty one left out (ADO #698).
  const long = longTextSections(fieldDefinitions).map(({ definition, heading }) => ({ heading, text: longTextValue(fields.customFields?.[definition.referenceName]) }))
  return `---\n${yaml}${custom}---\n\n${renderSections(fields.type, sections, emptySections, long)}\n`
}

// ---------------------------------------------------------------------------
// The check

interface Parsed {
  path: string
  repo: string
  problems: string[]
  fields: Partial<WorkItemFields>
  sections: WorkItemSections
  /** An ADO Work Item's Custom fields with the text's edits on them. */
  customFields?: Record<string, unknown>
  warnings?: string[]
}

const isWholeNumber = (value: unknown): value is number => typeof value === 'number' && Number.isInteger(value)
const list = (values: readonly (string | number)[]) =>
  values.length === 1 ? String(values[0]) : `${values.slice(0, -1).join(', ')} or ${values[values.length - 1]}`

/** One file on its own: everything but duplicate IDs and Parents, which need the others. */
function parseOne({ path, text, customFields: stored }: WorkItemSource, states: StateSources, lenientState = false, lenientCustomFields = false): Parsed {
  const repo = workItemRepoOf(path) ?? ''
  const problems: string[] = []
  const fields: Partial<WorkItemFields> = {}
  const split = splitFrontMatter(text)
  if (!split) {
    return { path, repo, problems: ['Bad YAML: the file has no frontmatter between --- lines.'], fields, sections: parseSections(text) }
  }
  const doc = parseDocument(split.yaml, { schema: 'core', uniqueKeys: true })
  if (doc.errors.length > 0 || !isMap(doc.contents)) {
    const reason = doc.errors[0]?.message.split('\n')[0] ?? 'the frontmatter must be a set of keys and values'
    return { path, repo, problems: [`Bad YAML: ${reason}`], fields, sections: parseSections(split.body) }
  }
  const data = doc.toJSON() as Record<string, unknown>

  if (data.id === undefined) problems.push('Missing id.')
  else if (!isWholeNumber(data.id) || !data.id || (data.id < 0 && states.repos[repo]?.backend !== 'ado')) problems.push('id must be a whole number from 1.')
  else {
    fields.id = data.id
    const named = idFromFileName(path)
    if (named !== data.id) problems.push(`id ${data.id} doesn't match the file name, which must start with "${data.id}-".`)
  }

  if (data.type === undefined) problems.push('Missing type.')
  else if (!WORK_ITEM_TYPES.includes(data.type as WorkItemType)) {
    problems.push(`Unknown type "${String(data.type)}": it must be ${list(WORK_ITEM_TYPES)}.`)
  } else fields.type = data.type as WorkItemType

  if (data.title === undefined || data.title === null || String(data.title).trim() === '') problems.push('Missing title.')
  else {
    fields.title = String(data.title)
    if (typeof data.title !== 'string') problems.push('title must be text.')
    else if (data.title.length > MAX_TITLE_LENGTH) problems.push(`title is longer than ${MAX_TITLE_LENGTH} characters.`)
  }

  // With no type to go by, the Repo's States can't be told; the Workspace's still hold a Local Repo's.
  const names = statesFor(states, repo, fields.type ?? 'User Story').map((state) => state.name)
  if (data.state === undefined || data.state === null) fields.state = names[0] ?? ''
  // With none to check against (an ADO process not cached yet), Azure DevOps's State stands.
  else if (typeof data.state === 'string' && (names.length === 0 || lenientState || names.includes(data.state))) fields.state = data.state
  else problems.push(names.length === 0 ? 'state must be text.' : `Unknown State "${String(data.state)}": it must be ${list(names)}.`)

  if (data.queue === undefined || data.queue === null) fields.queue = DEFAULT_QUEUE
  else if (QUEUES.includes(data.queue as Queue)) fields.queue = data.queue as Queue
  else problems.push(`Unknown Queue "${String(data.queue)}": it must be ${list(QUEUES)}.`)

  if (data.priority !== undefined && data.priority !== null) {
    if (PRIORITIES.includes(data.priority as (typeof PRIORITIES)[number])) fields.priority = data.priority as number
    else problems.push(`priority must be ${list(PRIORITIES)}.`)
  }

  if (data.storyPoints !== undefined && data.storyPoints !== null) {
    if (fields.type && !hasStoryPoints(fields.type)) problems.push('Only User Stories and Bugs have storyPoints.')
    else if (typeof data.storyPoints !== 'number' || data.storyPoints < 0) problems.push('storyPoints must be a number from 0.')
    else fields.storyPoints = data.storyPoints
  }

  fields.tags = []
  if (data.tags !== undefined && data.tags !== null) {
    const tags = Array.isArray(data.tags) ? data.tags : [data.tags]
    if (tags.some((tag) => typeof tag !== 'string' || !isTag(tag))) {
      problems.push('tags must be a list of words, none containing "," or ";".')
    } else fields.tags = tags as string[]
  }

  if (data.parent !== undefined && data.parent !== null) {
    if (isWholeNumber(data.parent) && (data.parent >= 1 || (data.parent < 0 && states.repos[repo]?.backend === 'ado'))) fields.parent = data.parent
    else problems.push("parent must be its Parent's ID, a whole number.")
  }

  if (data.due !== undefined && data.due !== null) {
    if (isCalendarDay(data.due)) fields.due = data.due
    else problems.push('due must be a date, YYYY-MM-DD.')
  }

  if (data.scheduled !== undefined && data.scheduled !== null) {
    if (isScheduledAt(data.scheduled)) fields.scheduled = data.scheduled
    else problems.push('scheduled must be a date, YYYY-MM-DD, or a local date and time, YYYY-MM-DDTHH:MM.')
  }

  if (data.timeSpent !== undefined && data.timeSpent !== null) {
    if (isWholeNumber(data.timeSpent) && data.timeSpent >= 0) fields.timeSpent = data.timeSpent
    else problems.push('timeSpent must be a whole number of minutes from 0.')
  }

  if (data.calendar !== undefined && data.calendar !== null) {
    const link = calendarLinkOf(data.calendar)
    if (link) fields.calendar = link
    else {
      problems.push(
        `calendar must be a provider (${list(CALENDAR_PROVIDERS)}), a calendarId and an eventId, with an optional url starting https:// or http://.`,
      )
    }
  }

  for (const key of ['created', 'updated'] as const) {
    if (data[key] === undefined || data[key] === null) continue
    if (typeof data[key] === 'string') fields[key] = data[key]
    else problems.push(`${key} must be a date and time.`)
  }

  if (data.rank !== undefined && data.rank !== null) {
    if (typeof data.rank === 'number' && Number.isFinite(data.rank)) fields.rank = data.rank
    else problems.push('rank must be a number.')
  }

  // An ADO Work Item's dotted keys and long-text sections are its Custom fields (ADO #697, #698); a Local one has none.
  const definitions = states.repos[repo]?.backend === 'ado' && fields.type ? fieldDefinitionsFor(states, repo, fields.type) : undefined
  const body = splitBody(split.body, fields.type, longTextSections(definitions))
  const sections = body.sections
  if (states.repos[repo]?.backend !== 'ado' || !fields.type) return { path, repo, problems, fields, sections }
  const custom = checkCustomFields({
    data, type: fields.type, definitions, sections: body.custom, stored, lenient: lenientCustomFields,
  })
  problems.push(...custom.problems)
  return { path, repo, problems, fields, sections, customFields: custom.customFields, warnings: custom.warnings }
}

/** A checked file's Work Item, with its Custom fields when it has any. */
function itemOf(file: Parsed, done: boolean): WorkItem {
  const item: WorkItem = { ...(file.fields as WorkItemFields), path: file.path, repo: file.repo, done, sections: file.sections }
  if (file.customFields && Object.keys(file.customFields).length > 0) item.customFields = file.customFields
  return item
}

function validOf(file: Parsed, done: boolean): CheckedWorkItem {
  const item = itemOf(file, done)
  return { status: 'valid', path: file.path, repo: file.repo, item, ...(file.warnings?.length ? { warnings: file.warnings } : {}) }
}

/**
 * Parses one Work Item snapshot on its own (without cross-item Parent checks
 * and allowing any string State) for three-way merging a stale save against
 * its base before validating the merged result. `lenientCustomFields`, for
 * the base: a Custom field value the check would refuse is taken as unchanged.
 */
export function parseWorkItem(
  source: WorkItemSource,
  states: readonly WorkspaceState[] | StateSources = DEFAULT_STATES,
  { lenientCustomFields = false }: { lenientCustomFields?: boolean } = {},
): CheckedWorkItem {
  const from = asStateSources(states)
  const file = parseOne(source, from, true, lenientCustomFields)
  if (file.problems.length > 0) {
    return { status: 'invalid', path: file.path, repo: file.repo, problems: file.problems, id: file.fields.id, title: file.fields.title }
  }
  const fields = file.fields as WorkItemFields
  return validOf(file, isDoneState(statesFor(from, file.repo, fields.type), fields.state))
}

/**
 * Checks every Work Item file together, since duplicate IDs and Parents
 * depend on the others. Both files of a duplicate ID are invalid. IDs and
 * Parents are scoped to one Repo (by its path), so two
 * Repos may each have a #1, and a Parent is always in the same Repo. A
 * `state` must be one of its Repo's States for its type: `states` is either a
 * States source or the Workspace's list, the default one if not given.
 */
export function checkWorkItems(
  sources: readonly WorkItemSource[],
  states: readonly WorkspaceState[] | StateSources = DEFAULT_STATES,
): CheckedWorkItem[] {
  const from = asStateSources(states)
  const parsed = sources.map((source) => parseOne(source, from))
  const byId = new Map<string, Parsed[]>()
  for (const file of parsed) {
    if (file.fields.id === undefined) continue
    const k = workItemKey(file.repo, file.fields.id)
    byId.set(k, [...(byId.get(k) ?? []), file])
  }

  for (const file of parsed) {
    const { id, type, parent } = file.fields
    if (id !== undefined) {
      const others = byId.get(workItemKey(file.repo, id))!.filter((other) => other !== file)
      if (others.length > 0) file.problems.push(`Duplicate ID: #${id} is also used by ${others.map((o) => o.path).join(', ')}.`)
    }
    if (!type) continue
    const wanted = PARENT_TYPES[type]
    if (parent === undefined) continue
    if (wanted.length === 0) {
      file.problems.push('An Epic has no Parent.')
      continue
    }
    const candidates = byId.get(workItemKey(file.repo, parent)) ?? []
    if (candidates.length === 0) {
      file.problems.push(
        file.repo === ''
          ? `Parent #${parent} doesn't exist.`
          : `Parent #${parent} doesn't exist in ${file.repo}: a Parent must be in the same Repo.`,
      )
    }
    else if (candidates.length > 1) file.problems.push(`Parent #${parent} is ambiguous: more than one file has that ID.`)
    else if (!wanted.includes(candidates[0]!.fields.type!)) {
      const actual = candidates[0]!.fields.type
      const is = actual ? `is ${article(actual)}` : 'has no type the app can read'
      file.problems.push(`Parent #${parent} ${is}; ${article(type)}'s Parent must be ${list(wanted.map(article))}.`)
    }
  }

  return parsed.map((file) => {
    if (file.problems.length > 0) {
      return { status: 'invalid', path: file.path, repo: file.repo, problems: file.problems, id: file.fields.id, title: file.fields.title }
    }
    const fields = file.fields as WorkItemFields
    return validOf(file, isDoneState(statesFor(from, file.repo, fields.type), fields.state))
  })
}

function article(word: string): string {
  return /^[AEIO]/.test(word) ? `an ${word}` : `a ${word}`
}

/** The valid Work Items whose Parent is `parent`, in its own Repo: those a Delete leaves without one. */
export function childrenOf(checked: readonly CheckedWorkItem[], parent: Pick<WorkItem, 'id' | 'repo'>): WorkItem[] {
  return checked.flatMap((c) => (c.status === 'valid' && c.repo === parent.repo && c.item.parent === parent.id ? [c.item] : []))
}

/**
 * The Work Items a Work Item's tab links to (Work Item 189): its Parent and its
 * children, in its own Repo, children by rank. The Parent is the one the
 * frontmatter names now, so a change in the picker shows at once; null when it
 * names none or none is found.
 */
export function workItemLinks(
  checked: readonly CheckedWorkItem[],
  of: { id: number; repo: string; parent?: number },
): { parent: WorkItem | null; children: WorkItem[] } {
  const found =
    of.parent === undefined ? undefined : checked.find((c) => c.status === 'valid' && c.repo === of.repo && c.item.id === of.parent)
  const parent = found?.status === 'valid' ? found.item : null
  const rank = (item: WorkItem) => item.rank ?? item.id
  const children = childrenOf(checked, of).sort((a, b) => rank(a) - rank(b) || a.id - b.id)
  return { parent, children }
}

/** `#42 Title`, as the Explorer, tabs and pickers show a Work Item. */
export function workItemLabel(checked: CheckedWorkItem): string {
  const fileName = checked.path.split('/').pop()!.replace(/\.md$/i, '')
  if (checked.status === 'valid') return `#${checked.item.id} ${checked.item.title}`
  if (checked.id !== undefined && checked.title) return `#${checked.id} ${checked.title}`
  return fileName
}

// ---------------------------------------------------------------------------
// Time spent (Work Item 205)

/** Minutes as the Work Item tab shows them: `0 min`, `25 min`, `2 h`, `1 h 25 min`. */
export function formatTimeSpent(minutes: number): string {
  const hours = Math.floor(minutes / 60)
  const rest = minutes % 60
  if (hours === 0) return `${rest} min`
  return rest === 0 ? `${hours} h` : `${hours} h ${rest} min`
}

/**
 * Minutes from what is typed in the Work Item tab: `90`, `25 min`, `1 h 30 min`, `1h30m`, `1.5 h` or `1:30`.
 * Blank is `undefined` (none); anything else it can't read is `null`.
 */
export function parseTimeSpent(text: string): number | undefined | null {
  const typed = text.trim().toLowerCase()
  if (typed === '') return undefined
  if (/^\d+$/.test(typed)) return Number(typed)
  const clock = /^(\d+):([0-5]\d)$/.exec(typed)
  if (clock) return Number(clock[1]) * 60 + Number(clock[2])
  const parts = /^(?:(\d+(?:\.\d+)?)\s*h(?:ours?|rs?)?)?\s*(?:(\d+)\s*m(?:in(?:utes?|s)?)?)?$/.exec(typed)
  if (parts && (parts[1] !== undefined || parts[2] !== undefined)) return Math.round(Number(parts[1] ?? 0) * 60) + Number(parts[2] ?? 0)
  return null
}

/** The whole minutes a timer's elapsed milliseconds add to Time spent, to the nearest minute: under 30 seconds adds none. */
export function minutesToRecord(elapsedMs: number): number {
  return Math.round(Math.max(0, elapsedMs) / 60_000)
}
