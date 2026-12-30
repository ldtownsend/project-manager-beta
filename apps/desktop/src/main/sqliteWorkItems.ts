import type { NewWorkItem, WorkItemFile, WorkItemSaveResult } from '../shared/api'
import {
  checkWorkItems, customSectionsOfText, DEFAULT_QUEUE, fieldDefinitionsFor, frontMatterValue, idFromFileName, isDoneState, newWorkItemText, parseWorkItem, sectionsOf, setFields, slugify, stateBlock,
  statesFor, workItemPath, workItemRepoOf, type CheckedWorkItem, type ValidWorkItem, type WorkItem, type WorkItemFields,
  type WorkItemSections,
} from '../shared/workItems'
import { customFieldChanges, longTextSections } from '../shared/tabCustomFields'
import type { AdoFieldDefinition } from '../shared/ado'
import { adoOrgUrl, resolveRepoWorkItems, type WorkItemsSettings } from '../shared/workItemsBackend'
import { adoPrefix, adoUid, localUid, type StoredWorkItem, type WorkItemDb } from './workItemDb'
import type { createWorkItemSync } from './workItemSync'
import { realpath } from 'node:fs/promises'
import { locate } from './fileSystem'
import { findRepos, readWorkspaceSettings } from './repos'
import { highestLegacyId, readLegacyWorkItems } from './legacyWorkItems'
import { readStateSources } from './stateSources'
import { adoHtmlToMarkdown } from './adoHtml'
import { adoScopes, ownsRow, type WorkItemEdit } from './adoWorkItems'

type Sync = ReturnType<typeof createWorkItemSync>
interface Options {
  db: WorkItemDb | null
  sync(): Sync | undefined
  now(): Date
  changed(change?: { uids?: string[]; paths?: string[] }): void
}

/**
 * A Work Item's text, as its tab and the plugin's tools see it: without the
 * sections it has nothing in, and a section Azure DevOps holds as HTML in
 * Markdown, so the tab doesn't show its tags. Given its type's field
 * definitions, an ADO Work Item's short Custom fields follow its built-in
 * keys (ADO #697), and its long-text ones are sections after Acceptance
 * Criteria, an html one held as HTML in Markdown too (ADO #698).
 */
export const editorText = (item: WorkItem, fieldDefinitions?: readonly AdoFieldDefinition[]) =>
  newWorkItemText({ ...item, customFields: shownCustomFields(item) }, shownSections(item), { emptySections: false, fieldDefinitions })

function shownSections({ sections, bodyFormat = {} }: WorkItem): WorkItemSections {
  const shown = { ...sections }
  for (const key of Object.keys(shown) as (keyof WorkItemSections)[]) {
    if (bodyFormat[key] === 'HTML' && shown[key] !== undefined) shown[key] = adoHtmlToMarkdown(shown[key])
  }
  return shown
}

function shownCustomFields({ customFields, bodyFormat = {} }: WorkItem): WorkItem['customFields'] {
  if (!customFields) return customFields
  const shown = { ...customFields }
  for (const [ref, value] of Object.entries(shown)) {
    if (bodyFormat[ref] === 'HTML' && typeof value === 'string') shown[ref] = adoHtmlToMarkdown(value)
  }
  return shown
}

/**
 * A Work Item as its Tab's text holds it, to compare a save with: its
 * sections, and its long-text Custom fields, as Markdown read back from that
 * text, so whitespace, CRLF or HTML in an untouched field isn't an edit.
 */
function asShown(item: WorkItem, fieldDefinitions: readonly AdoFieldDefinition[] | undefined): WorkItem {
  const text = editorText(item, fieldDefinitions)
  const longText = longTextSections(fieldDefinitions)
  const shown: WorkItem = { ...item, bodyFormat: undefined, sections: sectionsOf(text, item.type, longText) }
  if (!longText.length) return shown
  const custom: Record<string, unknown> = { ...item.customFields }
  for (const [ref, value] of Object.entries(customSectionsOfText(text, item.type, longText))) {
    if (value) custom[ref] = value
    else delete custom[ref]
  }
  if (Object.keys(custom).length) shown.customFields = custom
  else delete shown.customFields
  return shown
}

/**
 * A Local Repo's key, the `<repo>` of its uids (`local:<repo>:<id>`): its
 * folder's canonical path on this machine (`realpath`, else the path as
 * given), so every Workspace naming the folder, by any path, has its Work
 * Items. A moved folder loses them for now (ADO #573).
 */
export const localRepoKey = (folder: string) => realpath(folder).catch(() => folder)

/** The slug part of `<id>-<slug>.md` from a Work Item path, if any. */
function slugFromPath(path: string): string | null {
  const match = /^-?\d+-(.+)\.md$/i.exec(path.split('/').pop() ?? path)
  return match ? match[1]!.toLowerCase() : null
}

/** Absolute Local keys keep two Workspaces' Home repos (and equally named children) separate. */
export function putLocal(db: WorkItemDb, key: string, item: WorkItem, stamp: string) {
  const uid = localUid(key, item.id)
  db.items.put({
    uid, repo: key, backend: 'local', remoteId: item.id, rev: 0, deleted: false,
    title: item.title, type: item.type, state: item.state, done: item.done, tags: item.tags,
    parentUid: item.parent === undefined ? undefined : localUid(key, item.parent),
    priority: item.priority, storyPoints: item.storyPoints, due: item.due, timeSpentMinutes: item.timeSpent,
    createdAt: item.created ?? stamp, updatedAt: item.updated ?? stamp,
    bodyFormat: {}, customFields: {}, reproSteps: '', ...item.sections,
  })
  const fileSlug = slugFromPath(item.path)
  if (fileSlug) db.recordSlug(uid, fileSlug)
  db.sidecar.set(uid, { queue: item.queue, rank: item.rank, scheduled: item.scheduled, calendar: item.calendar })
}

function editable(item: WorkItem): WorkItemEdit {
  return {
    title: item.title, state: item.state, priority: item.priority, storyPoints: item.storyPoints,
    tags: item.tags, due: item.due, timeSpentMinutes: item.timeSpent, ...item.sections,
    queue: item.queue, rank: item.rank, scheduled: item.scheduled, calendar: item.calendar,
  }
}

const MERGE_FIELDS = [
  'title', 'state', 'priority', 'storyPoints', 'tags', 'due', 'timeSpent',
  'queue', 'rank', 'scheduled', 'calendar', 'parent',
] as const

const sameValue = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b)

/**
 * Three-way field merge of a Tab save (`tab`) from what it opened (`base`)
 * onto what is in the store now (`current`): keeps fields changed only in
 * `current`, applies fields changed only in `tab`, and reports a conflict when
 * both sides changed the same field to different values.
 */
function mergeWorkItem(base: WorkItem, tab: WorkItem, current: WorkItem): { status: 'merged'; item: WorkItem } | { status: 'conflict' } {
  const merged: WorkItem = { ...current, sections: { ...current.sections } }
  for (const key of MERGE_FIELDS) {
    if (sameValue(tab[key], base[key])) continue
    if (sameValue(current[key], base[key]) || sameValue(current[key], tab[key])) {
      ;(merged as unknown as Record<string, unknown>)[key] = tab[key]
    } else {
      return { status: 'conflict' }
    }
  }
  const sectionKeys: (keyof WorkItem['sections'])[] = current.type === 'Bug'
    ? ['description', 'acceptanceCriteria', 'reproSteps']
    : ['description', 'acceptanceCriteria']
  for (const key of sectionKeys) {
    if (sameValue(tab.sections[key], base.sections[key])) continue
    if (sameValue(current.sections[key], base.sections[key]) || sameValue(current.sections[key], tab.sections[key])) {
      merged.sections[key] = tab.sections[key] ?? ''
    } else {
      return { status: 'conflict' }
    }
  }
  // Custom fields one by one, by reference name (ADO #697).
  const custom = { ...current.customFields }
  for (const [ref, value] of Object.entries(customFieldChanges(base.customFields, tab.customFields) ?? {})) {
    const held = current.customFields?.[ref] ?? null
    if (!sameValue(held, base.customFields?.[ref] ?? null) && !sameValue(held, value)) return { status: 'conflict' }
    if (value === null) delete custom[ref]
    else custom[ref] = value
  }
  if (Object.keys(custom).length) merged.customFields = custom
  else delete merged.customFields
  return { status: 'merged', item: merged }
}

/** Only send actual changes. In particular a rank edit must never enqueue an ADO patch. */
function difference(before: WorkItem, after: WorkItem): WorkItemEdit {
  const previous = editable(before)
  const changes = editable(after)
  for (const key of Object.keys(changes) as (keyof WorkItemEdit)[]) {
    if (JSON.stringify(previous[key]) === JSON.stringify(changes[key])) delete changes[key]
  }
  // Only the Custom fields that changed, a cleared one as null (ADO #697).
  const custom = customFieldChanges(before.customFields, after.customFields)
  if (custom) changes.customFields = custom
  return changes
}

/**
 * Load settings before each command. Once loaded, reads and writes are synchronous
 * so two callers can't allocate the same ID or overwrite a concurrent timer tick.
 * Paths are virtual addresses for (Repo, ID). Slugs are only for readable links.
 */
export async function sqliteWorkItems(root: string, options: Options) {
  const db = options.db
  if (!db?.isOpen()) throw new Error('Work Items database unavailable. Check work-items.db in the app data folder.')
  let settings!: WorkItemsSettings
  const workspace = await readWorkspaceSettings(root, {}, value => { settings = value })
  const found = await findRepos(root, { settings: workspace })
  const repos = ['', ...found.map(r => r.path)]
  const states = await readStateSources(root, workspace, { db, settings })
  const keys = new Map(await Promise.all(repos.map(async repo => [repo, await localRepoKey(locate(root, repo))] as const)))
  const keyOf = (repo: string) => keys.get(repo)!
  const now = () => options.now().toISOString()
  const config = (repo: string) => {
    if (!repos.includes(repo)) throw new Error(`${repo} is not a Repo in this Workspace.`)
    return resolveRepoWorkItems(settings, repo)
  }
  // The area each ADO-backed Repo syncs, as the sync engine has it.
  const scopes = adoScopes(repos.map(repoKey => ({ repoKey, config: config(repoKey) })))
  /** Whether a row is one of this Repo's: a Local one by its key; an ADO one by project and area, whichever Workspace pulled it. */
  const inRepo = (repo: string, row: StoredWorkItem) => {
    const scope = scopes.get(repo)
    return row.backend === 'ado' ? !!scope && ownsRow(scope, repo, row) : row.uid === uidOf(repo, row.remoteId)
  }
  const uidOf = (repo: string, id: number) => {
    const target = config(repo)
    if (target.backend === 'local') return localUid(keyOf(repo), id)
    const uid = adoUid(target.org, target.project, id)
    return id < 0 ? db.resolveDraft(uid) : uid
  }
  const engine = () => {
    const sync = options.sync()
    if (!sync) throw new Error('Work Item sync is unavailable.')
    return sync
  }

  /** A row's Parent, unless it's deleted: a child keeps it while it's only outside the pull filters. */
  function parentOf(row: StoredWorkItem) {
    const parent = row.parentUid === undefined ? undefined : db!.items.get(row.parentUid)
    return parent && !parent.deleted ? parent : undefined
  }
  function view(row: StoredWorkItem, repo: string): WorkItem {
    const side = db!.sidecar.get(row.uid)
    const id = row.remoteId
    const { type, state, title, priority, storyPoints, tags, description, acceptanceCriteria, reproSteps } = row
    const allowed = statesFor(states, repo, type)
    return {
      id, type, state, title, priority, storyPoints, tags, repo, uid: row.uid,
      path: workItemPath(id, title, repo), created: row.createdAt, updated: row.updatedAt,
      done: allowed.length ? isDoneState(allowed, state) : row.done,
      sections: { description, acceptanceCriteria, ...(type === 'Bug' ? { reproSteps } : {}) },
      bodyFormat: row.bodyFormat,
      parent: parentOf(row)?.remoteId,
      queue: side.queue ?? DEFAULT_QUEUE, rank: side.rank, scheduled: side.scheduled, calendar: side.calendar,
      due: side.dueLocal ?? row.due, timeSpent: side.timeSpentLocal ?? row.timeSpentMinutes,
      webUrl: row.backend === 'ado' ? adoWebUrl(repo, id) : undefined,
      ...(row.backend === 'ado' && Object.keys(row.customFields).length > 0 ? { customFields: row.customFields } : {}),
    }
  }
  /** Where Azure DevOps shows the Work Item; none for a draft, which it doesn't have yet. */
  function adoWebUrl(repo: string, id: number) {
    const target = config(repo)
    const org = target.backend === 'ado' && id > 0 ? adoOrgUrl(target.org) : null
    return org && target.backend === 'ado' && target.project
      ? `${org}/${encodeURIComponent(target.project)}/_workitems/edit/${id}`
      : undefined
  }
  function rowsOf(repo: string, includeFiltered = false) {
    const target = config(repo)
    const rows = target.backend === 'ado'
      ? db!.items.list({ prefix: adoPrefix(target.org, target.project), includeFiltered })
      : db!.items.list({ repo: keyOf(repo), includeFiltered })
    return rows.filter(row => inRepo(repo, row))
  }
  function listRepo(repo: string) {
    return rowsOf(repo).map(row => view(row, repo))
  }
  function list() {
    return repos.flatMap(listRepo).sort((a, b) => a.id - b.id || a.path.localeCompare(b.path))
  }
  function checked(): ValidWorkItem[] {
    return list().map(item => ({ status: 'valid', repo: item.repo, path: item.path, item }))
  }
  function get(repo: string, id: number) {
    const row = db!.items.get(uidOf(repo, id))
    if (!row || row.deleted || row.filtered || !inRepo(repo, row)) return
    return view(row, repo)
  }
  /**
   * Resolves a Work Item path link `<repo>/work-items/<id>-<slug>.md` to its
   * current path only when `<slug>` matches the item's current title slug or a
   * historical slug recorded for that item (including the legacy filename it
   * was imported from). An unrelated slug with the same ID returns null.
   */
  function resolveSlug(repo: string, id: number, slug: string): string | null {
    const item = get(repo, id)
    if (!item) return null
    const wanted = slug.toLowerCase()
    if (wanted === slugify(item.title) || db!.hasSlug(item.uid!, wanted)) return item.path
    return null
  }
  function at(path: string) {
    const repo = workItemRepoOf(path)
    const id = idFromFileName(path)
    if (repo === null || id === null || !repos.includes(repo)) throw new Error(`${path} is not a Work Item`)
    return get(repo, id)
  }
  /** A Work Item's text with its short Custom fields, as its tab edits it. */
  function textOf(item: WorkItem) {
    return editorText(item, fieldDefinitionsFor(states, item.repo, item.type))
  }
  function open(path: string): WorkItemFile {
    const item = at(path)
    return item ? { status: 'ok', item, text: textOf(item) } : { status: 'missing' }
  }
  /**
   * The Work Items a Parent can be among: the Repo's that aren't deleted,
   * those outside the pull filters too, and for ADO any of its project's, as
   * an Epic may sit in another team's area.
   */
  function parentCandidates(repo: string) {
    const target = config(repo)
    const rows = target.backend === 'ado'
      ? db!.items.list({ prefix: adoPrefix(target.org, target.project), includeFiltered: true })
      : rowsOf(repo, true)
    return rows.map(row => view(row, repo))
  }
  function validate(path: string, text: string, before?: WorkItem): CheckedWorkItem {
    const repo = workItemRepoOf(path)!
    const related = parentCandidates(repo).filter(i => i.id !== before?.id).map(item => ({ path: item.path, text: editorText(item) }))
    // Its dotted keys are checked against the Custom field values stored now.
    const result = checkWorkItems([{ path, text, customFields: before?.customFields }, ...related], states)[0]!
    if (result.status === 'invalid') return result
    const { item } = result
    const blocked = stateBlock(states, repo, item.type)
    if (blocked && (before?.state !== item.state || before.type !== item.type)) return { status: 'invalid', path, repo, problems: [blocked] }
    return result
  }
  function create(input: NewWorkItem) {
    const repo = input.repo ?? ''
    const target = config(repo)
    const items = listRepo(repo)
    const id = target.backend === 'ado' ? Math.min(0, ...items.map(i => i.id)) - 1
      : Math.max(0, highestLegacyId(root, repo), ...db!.items.list({ repo: keyOf(repo), includeDeleted: true }).map(i => i.remoteId)) + 1
    const title = input.title.trim()
    const path = workItemPath(id, title, repo)
    const fields = {
      ...input, id, title, tags: [], state: input.state ?? statesFor(states, repo, input.type)[0]?.name ?? '',
      rank: Math.floor(Math.max(0, ...items.map(i => i.rank ?? 0))) + 1, queue: input.queue ?? DEFAULT_QUEUE,
    }
    const result = validate(path, newWorkItemText(fields, input.sections))
    if (result.status === 'invalid') throw new Error(result.problems.join(' '))
    const item = result.item
    if (target.backend === 'ado') {
      const edit = editable(item)
      // With no Queue asked for, the engine gives it one from its State and the Repo's filters.
      if (input.queue === undefined) delete edit.queue
      const uid = engine().create(repo, { ...edit, type: item.type, title, parentUid: item.parent ? uidOf(repo, item.parent) : undefined })
      const draft = db!.items.get(uid)!
      return { id: draft.remoteId, path: workItemPath(draft.remoteId, title, repo) }
    }
    db!.transaction(() => putLocal(db!, keyOf(repo), item, now()))
    options.changed({ uids: [localUid(keyOf(repo), id)], paths: [path] })
    return { id, path }
  }

  /**
   * Writes an edit. A Local Work Item's `done` follows its State, and
   * `updated` is stamped unless `stamp` is false or only its rank changed.
   */
  function write(before: WorkItem, after: WorkItem, stamp = true) {
    const { repo, uid } = before
    const edit = difference(before, after)
    if (config(repo).backend === 'ado') {
      if (Object.keys(edit).length) engine().update(uid!, edit)
      if (before.parent !== after.parent) engine().reparent(uid!, after.parent ? uidOf(repo, after.parent) : null)
    } else {
      const edited = before.parent !== after.parent || Object.keys(edit).some(key => key !== 'rank')
      const updated = stamp && edited ? now() : before.updated
      const allowed = statesFor(states, repo, after.type)
      const done = allowed.length ? isDoneState(allowed, after.state) : after.done
      const afterPath = workItemPath(after.id, after.title, after.repo)
      db!.transaction(() => putLocal(db!, keyOf(repo), { ...after, done, created: before.created, updated }, now()))
      options.changed({ uids: [uid ?? localUid(keyOf(repo), after.id)], paths: before.path === afterPath ? [afterPath] : [before.path, afterPath] })
    }
  }
  function save(path: string, text: string, saveOptions?: { onlyIfExists?: boolean; base?: string }): WorkItemSaveResult {
    const before = at(path)
    if (!before) return { status: 'missing' }
    const normalizeDraft = (raw: string) => {
      const rawId = frontMatterValue(raw, 'id')
      if (typeof rawId === 'number' && rawId < 0 && uidOf(before.repo, rawId) === before.uid) return setFields(raw, { id: before.id })
      return raw
    }
    if (idFromFileName(path) !== before.id) text = setFields(text, { id: before.id })
    // Diff against the editor's round-tripped sections so whitespace or CRLF in an untouched HTML body isn't treated as an edit.
    // Its sections are now Markdown, so none is converted again; its long-text Custom fields likewise (ADO #698).
    const shown = asShown(before, fieldDefinitionsFor(states, before.repo, before.type))
    let after: WorkItem
    let warnings: string[] | undefined
    if (saveOptions?.base !== undefined) {
      let baseText: string
      try {
        baseText = normalizeDraft(saveOptions.base)
      } catch {
        return { status: 'conflict' }
      }
      const parsedTab = parseWorkItem({ path: before.path, text, customFields: shown.customFields }, states)
      if (parsedTab.status === 'invalid') return { status: 'rejected', problems: parsedTab.problems }
      if (before.type !== parsedTab.item.type) return { status: 'rejected', problems: ['A Work Item’s type cannot be changed.'] }
      const parsedBase = parseWorkItem({ path: before.path, text: baseText, customFields: shown.customFields }, states, { lenientCustomFields: true })
      if (parsedBase.status === 'invalid') return { status: 'conflict' }
      warnings = parsedTab.warnings
      const merged = mergeWorkItem(parsedBase.item, parsedTab.item, shown)
      if (merged.status === 'conflict') return { status: 'conflict' }
      const validated = validate(before.path, textOf(merged.item), shown)
      if (validated.status === 'invalid') return { status: 'rejected', problems: validated.problems }
      after = validated.item
    } else {
      const result = validate(before.path, text, shown)
      if (result.status === 'invalid') return { status: 'rejected', problems: result.problems }
      after = result.item
      warnings = result.warnings
      if (before.type !== after.type) return { status: 'rejected', problems: ['A Work Item’s type cannot be changed.'] }
    }
    if (Object.keys(difference(shown, after)).length || shown.parent !== after.parent) write(shown, after)
    return { status: 'saved', path: workItemPath(after.id, after.title, after.repo), ...(warnings?.length ? { warnings } : {}) }
  }
  function patch(path: string, fields: Partial<WorkItemFields>): WorkItemSaveResult {
    const item = at(path)
    if (!item) return { status: 'missing' }
    const result = validate(item.path, setFields(textOf(item), fields), asShown(item, fieldDefinitionsFor(states, item.repo, item.type)))
    if (result.status === 'invalid') return { status: 'rejected', problems: result.problems }
    const after: WorkItem = { ...item, ...fields }
    if (Object.keys(difference(item, after)).length || item.parent !== after.parent) write(item, after)
    return { status: 'saved', path: workItemPath(after.id, after.title, after.repo) }
  }
  function remove(path: string) {
    const item = at(path)
    if (!item) return { orphaned: [] }
    const children = listRepo(item.repo).filter(child => child.parent === item.id)
    if (config(item.repo).backend === 'ado') {
      for (const child of children) engine().reparent(child.uid!, null)
      engine().delete(item.uid!)
    } else {
      db!.transaction(() => {
        db!.replaceParentUid(item.uid!, null)
        db!.items.markDeleted(item.uid!)
      })
      options.changed({
        uids: [item.uid!, ...children.map(child => child.uid!).filter(Boolean)],
        paths: [item.path, ...children.map(child => child.path)],
      })
    }
    return { orphaned: children.map(child => child.path) }
  }
  function importPending(repo: string) {
    return config(repo).backend === 'local' && !db!.importDecided(keyOf(repo))
  }
  async function candidates(repo: string) {
    if (!importPending(repo)) return []
    const files = await readLegacyWorkItems(root, repo)
    const valid = checkWorkItems(files, states).flatMap(c => c.status === 'valid' ? [c.item] : [])
    // A parent with valid type and ID can still be invalid in another field.
    const byId = new Map(valid.map(item => [item.id, item]))
    const complete = (item: WorkItem): boolean => !item.parent || (byId.has(item.parent) && complete(byId.get(item.parent)!))
    return valid.filter(complete)
  }
  async function importOffers() {
    const counts = await Promise.all(repos.map(async repo => ({ repo, count: (await candidates(repo)).length })))
    return counts.filter(offer => offer.count)
  }
  async function decideImport(repo: string, accept: boolean) {
    if (config(repo).backend !== 'local') throw new Error('Only Local Repos can import Work Items.')
    const key = keyOf(repo)
    const importing = accept ? await candidates(repo) : []
    db!.transaction(() => {
      if (!importPending(repo)) return
      for (const item of importing) if (!db!.items.get(localUid(key, item.id))) putLocal(db!, key, item, now())
      db!.finishImport(key)
    })
    options.changed({
      uids: importing.map(item => localUid(key, item.id)),
      paths: importing.map(item => workItemPath(item.id, item.title, repo)),
    })
  }
  return { importOffers, decideImport, states, repos, found, config, checked, list, listRepo, at, get, resolveSlug, open, create, save, write, patch, remove }
}
export type ItemStore = Awaited<ReturnType<typeof sqliteWorkItems>>
