import type { AdoFieldValues, AdoScope, AdoWorkItem } from '../shared/ado'
import { decodeAdoMarkdown } from '../shared/adoMarkdown.mjs'
import { WORK_ITEM_TYPES, type WorkItemType } from '../shared/workItems'
import type { RepoWorkItems } from '../shared/workItemsBackend'
import type { AdoClient } from './adoClient'
import { adoUid, type AdoProcess, type Sidecar, type StoredWorkItem } from './workItemDb'

export type AdoConfig = Extract<RepoWorkItems, { backend: 'ado' }> & { excludedAreas?: string[] }
export type SyncClient = Pick<AdoClient, 'currentUser' | 'listTypes' | 'listStates' | 'typeFields' | 'queryIds' | 'getWorkItems'
  | 'createWorkItem' | 'updateWorkItem' | 'setParent' | 'deleteWorkItem'>

// Store the remote name with its process so a create can use the same name
// even when all we have locally is a User Story.
const scrumStory = 'Product Backlog Item'

export async function discoverProcess(ado: SyncClient, scope: AdoScope, stopped: () => boolean): Promise<AdoProcess> {
  const supported = await ado.listTypes(scope)
  const types: AdoProcess['types'] = {}
  for (const type of WORK_ITEM_TYPES) {
    if (stopped()) break
    const remoteType = type === 'User Story' && !supported.includes(type) ? scrumStory : type
    if (!supported.includes(remoteType)) {
      types[type] = null
      continue
    }
    const [states, { fields }] = await Promise.all([ado.listStates(scope, remoteType), ado.typeFields(scope, remoteType)])
    types[type] = { remoteType, states, fields }
  }
  return { types }
}

export const names = {
  title: 'System.Title', state: 'System.State', priority: 'Microsoft.VSTS.Common.Priority',
  storyPoints: 'Microsoft.VSTS.Scheduling.StoryPoints', tags: 'System.Tags',
  due: 'Microsoft.VSTS.Scheduling.DueDate', timeSpentMinutes: 'Microsoft.VSTS.Scheduling.CompletedWork',
  description: 'System.Description', acceptanceCriteria: 'Microsoft.VSTS.Common.AcceptanceCriteria', reproSteps: 'Microsoft.VSTS.TCM.ReproSteps',
}
export const bodies = ['description', 'acceptanceCriteria', 'reproSteps'] as const

export function fromAdo(scope: AdoScope, repo: string, process: AdoProcess, remote: AdoWorkItem): StoredWorkItem | undefined {
  const { id, rev, fields, markdownFields, parentId } = remote
  const remoteType = fields['System.WorkItemType']
  const type = WORK_ITEM_TYPES.find(t => (process.types[t]?.remoteType ?? t) === remoteType)
  if (!type || !process.types[type]) return
  const { states, fields: supported } = process.types[type]
  const text = (name: string) => String(fields[name] ?? '')
  const state = text(names.state)
  const points = fieldRef('storyPoints', type, supported)
  const parent = parentId ?? Number(fields['System.Parent'])
  const item: StoredWorkItem = {
    uid: adoUid(scope.org, scope.project, id), repo, backend: 'ado', remoteId: id, rev, type,
    title: text(names.title), state, done: states.some(s => s.name === state && s.done),
    parentUid: parent ? adoUid(scope.org, scope.project, parent) : undefined,
    priority: fields[names.priority] as number | undefined,
    storyPoints: points ? fields[points] as number | undefined : undefined,
    tags: tagsOf(remote).filter(tag => !/^pm-draft:[0-9a-f-]{36}$/i.test(tag)),
    createdAt: text('System.CreatedDate'), updatedAt: text('System.ChangedDate'),
    description: '', acceptanceCriteria: '', reproSteps: '', bodyFormat: {}, deleted: false,
  }
  const area = fields['System.AreaPath']
  if (area) item.areaPath = String(area)
  if (supported.includes(names.due)) item.due = text(names.due).slice(0, 10) || undefined
  if (supported.includes(names.timeSpentMinutes) && fields[names.timeSpentMinutes] != null) {
    item.timeSpentMinutes = Math.round(Number(fields[names.timeSpentMinutes]) * 60)
  }
  // Decode once at the boundary. Thus both the before-image and the value
  // used for a three-way merge are ordinary Markdown. Leave HTML untouched.
  for (const key of bodies) {
    const markdown = !text(names[key]) || markdownFields.includes(names[key])
    item.bodyFormat[key] = markdown ? 'Markdown' : 'HTML'
    const value = text(names[key])
    item[key] = markdown ? decodeAdoMarkdown(value) : value
  }
  return item
}

// Scrum estimates PBIs and Bugs in Effort. Prefer StoryPoints on mixed processes.
function fieldRef(key: Field, type: WorkItemType, supported: string[]) {
  if (key === 'storyPoints' && type !== 'User Story' && type !== 'Bug') return
  if (key === 'reproSteps' && type !== 'Bug') return
  if (supported.includes(names[key])) return names[key]
  const effort = 'Microsoft.VSTS.Scheduling.Effort'
  if (key === 'storyPoints' && supported.includes(effort)) return effort
}

const literal = (value: string) => `'${value.replaceAll("'", "''")}'`

/** ChangedDate exists even for custom Completed states with no ClosedDate.
 * A recent edit to a long-closed item brings it back into the window. */
export function query(config: AdoConfig, process: AdoProcess) {
  const { assignedToMe, closedHistoryDays } = config.filters
  const clauses = ['[System.TeamProject] = @project', `[System.AreaPath] UNDER ${literal(config.areaPath!)}`]
  for (const area of config.excludedAreas ?? []) clauses.push(`[System.AreaPath] NOT UNDER ${literal(area)}`)
  if (assignedToMe) clauses.push('[System.AssignedTo] = @Me')
  const types: string[] = []
  for (const type of WORK_ITEM_TYPES) {
    const info = process.types[type]
    if (!info) continue
    const done = info.states.filter(s => s.done || s.category === 'Removed').map(s => literal(s.name))
    const match = `[System.WorkItemType] = ${literal(info.remoteType ?? type)}`
    types.push(closedHistoryDays === null || !done.length ? match :
      `(${match} AND ([System.State] NOT IN (${done.join(', ')}) OR [System.ChangedDate] >= @Today - ${closedHistoryDays}))`)
  }
  if (!types.length) throw new Error('The project has no supported Work Item types.')
  clauses.push(`(${types.join(' OR ')})`)
  return `SELECT [System.Id] FROM WorkItems WHERE ${clauses.join(' AND ')}`
}

/** Whether an area path is the Repo's or under it, and not under a nested Repo's area. */
export function underArea(config: AdoConfig, areaPath: string) {
  const area = areaPath.toLowerCase()
  const under = (path: string) => area === path.toLowerCase() || area.startsWith(path.toLowerCase() + '\\')
  return under(config.areaPath!) && !config.excludedAreas?.some(under)
}

export function inArea(config: AdoConfig, row: AdoWorkItem) {
  return underArea(config, String(row.fields['System.AreaPath'] ?? ''))
}

/**
 * Whether a cached row is one of this Repo's ADO Work Items: its project's, in
 * its area. The database is per machine, so another Workspace may have pulled
 * it last, under its own name for the Repo; `repo` decides only for a row
 * cached before area paths were (ADO #573).
 */
export function ownsRow(config: AdoConfig, repoKey: string, row: StoredWorkItem) {
  if (row.backend !== 'ado' || row.uid !== adoUid(config.org, config.project, row.remoteId)) return false
  return row.areaPath === undefined ? row.repo === repoKey : underArea(config, row.areaPath)
}

/**
 * Each ADO-backed Repo of a Workspace with the area it syncs (`repoKey` is
 * `''` for the Home repo): its area path, less any nested Repo's. Two Repos
 * naming the same area of one project: the first owns it. A Repo with a
 * problem or no area path syncs nothing. The sync engine and the views both
 * go by this, so they agree on which Repo a Work Item is in.
 */
export function adoScopes(repos: { repoKey: string; config: RepoWorkItems }[]) {
  const desired = new Map<string, AdoConfig>()
  for (const { repoKey, config } of repos) {
    if (config.backend !== 'ado' || config.problem || !config.areaPath) continue
    const siblings = [...desired.values()].filter(c =>
      c.org.toLowerCase() === config.org.toLowerCase() && c.project.toLowerCase() === config.project.toLowerCase())
    const area = config.areaPath.toLowerCase()
    // The first exact match owns an area. Descendants always get their own
    // subtree, regardless of the order of Repos in Workspace settings.
    if (siblings.some(s => s.areaPath!.toLowerCase() === area)) continue
    const current = { ...config, excludedAreas: [] as string[] }
    for (const sibling of siblings) {
      const other = sibling.areaPath!.toLowerCase()
      if (area.startsWith(other + '\\')) sibling.excludedAreas!.push(config.areaPath)
      if (other.startsWith(area + '\\')) current.excludedAreas.push(sibling.areaPath!)
    }
    desired.set(repoKey, current)
  }
  return desired
}

type Field = keyof typeof names

/**
 * The fields not every process has, and where the sidecar keeps each for one
 * that lacks it. Set while that's unknown, a value is kept there and queued
 * too, until the process says which it is.
 */
export const OPTIONAL_FIELDS = [['due', 'dueLocal'], ['timeSpentMinutes', 'timeSpentLocal']] as const
type Edit = { [K in Field]?: StoredWorkItem[K] | (undefined extends StoredWorkItem[K] ? null : never) }
export type Values = Edit & { parentUid?: string | null; deleted?: boolean }
export interface Patch {
  before: Values
  values: Values
  /** Saved before the POST so recovery acknowledges only edits actually sent. */
  sent?: { token: string; through: number }
}

export function tagsOf(row: AdoWorkItem) {
  return String(row.fields[names.tags] ?? '').split(';').map(tag => tag.trim()).filter(Boolean)
}

export function draftQuery(token: string) {
  return `SELECT [System.Id] FROM WorkItems WHERE [System.TeamProject] = @project AND [System.Tags] CONTAINS ${literal(token)}`
}

function validate(values: Edit) {
  if (values.title !== undefined && (!values.title.trim() || values.title.length > 255)) throw new Error('Title must be 1–255 characters.')
  if (values.priority != null && ![1, 2, 3, 4].includes(values.priority)) throw new Error('Priority must be 1–4.')
}

/**
 * Puts edited values on a row. A multiline field edited here is written in
 * Markdown from then on, so its push says so (`multilineFieldsFormat`); an
 * HTML one left alone stays HTML and is never sent.
 */
export function apply(item: StoredWorkItem, values: Values, process: AdoProcess) {
  for (const [key, value] of Object.entries(values)) {
    if (value == null) Reflect.deleteProperty(item, key)
    else Object.assign(item, { [key]: value })
  }
  for (const key of bodies) {
    if (Object.hasOwn(values, key)) item.bodyFormat = { ...item.bodyFormat, [key]: 'Markdown' }
  }
  // With the type's process not cached, the State is unchanged and so is `done`.
  const info = process.types[item.type]
  if (info) item.done = info.states.some(s => s.name === item.state && s.done)
}

export function toAdo(values: Edit, type: WorkItemType, supported: string[]) {
  const fields: AdoFieldValues = {}
  for (const key of Object.keys(names) as Field[]) {
    if (!Object.hasOwn(values, key)) continue
    const ref = fieldRef(key, type, supported)
    if (!ref) continue
    const value = values[key]
    fields[ref] = Array.isArray(value) ? value.join('; ')
      : key === 'timeSpentMinutes' && typeof value === 'number' ? value / 60 : value ?? null
  }
  return fields
}

export type WorkItemEdit = Edit & Pick<Sidecar, 'rank' | 'queue' | 'scheduled' | 'calendar'>

/**
 * Splits an edit into what Azure DevOps is sent and what stays in the sidecar.
 * While the type's process isn't cached only its State can't change (nor can it
 * be created): the rest is queued, and pushed once the process is read. Whether
 * it has due and Time spent is unknown then (`OPTIONAL_FIELDS`), unless `item`
 * already has a value from Azure DevOps.
 */
export function splitEdit(type: WorkItemType, process: AdoProcess, input: WorkItemEdit, item?: StoredWorkItem) {
  validate(input)
  const info = process.types[type]
  if (info === null) throw new Error(`This Azure DevOps project has no ${type} Work Items.`)
  if (!info && input.state !== undefined) throw new Error(`${type} States haven’t loaded from Azure DevOps yet.`)
  const local: Sidecar = {}
  for (const key of ['queue', 'scheduled', 'rank', 'calendar'] as const) {
    if (Object.hasOwn(input, key)) Object.assign(local, { [key]: input[key] })
  }
  const edit: Edit = {}
  for (const key of Object.keys(names) as Field[]) {
    if (!Object.hasOwn(input, key)) continue
    if (!info || fieldRef(key, type, info.fields)) Object.assign(edit, { [key]: input[key] ?? null })
  }
  for (const [key, kept] of OPTIONAL_FIELDS) {
    if (!Object.hasOwn(input, key)) continue
    const supported = info ? info.fields.includes(names[key]) : item?.[key] !== undefined
    // Azure DevOps's field takes over from any value kept here before.
    Object.assign(local, { [kept]: supported ? undefined : input[key] ?? undefined })
  }
  return { edit, local }
}
