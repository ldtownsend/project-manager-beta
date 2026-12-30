import { randomUUID } from 'node:crypto'
import type { ApiEvents } from '../shared/api'
import type { AdoFieldValues, SyncStatus } from '../shared/ado'
import { AzError, problemOf } from './azErrors'
import { CONFLICT, DELETE_CONFLICT, OUT_OF_SCOPE, THEN } from '../shared/syncFailure'
import { defaultQueue, WORK_ITEM_TYPES, type WorkItemType } from '../shared/workItems'
import type { RepoWorkItems } from '../shared/workItemsBackend'
import {
  adoScopes, apply, bodies, combine, markdownFieldsOf, discoverProcess, isLongText, draftQuery, tagsOf, fromAdo, hasField, inArea, names, ownsRow, query, splitEdit, toAdo,
  type AdoConfig, OPTIONAL_FIELDS, type Patch, type SyncClient, type Values, type WorkItemEdit,
} from './adoWorkItems'
import { adoPrefix, adoUid, type AdoProcess, type QueuedChange, type Sidecar, type SyncOp, type StoredWorkItem, type WorkItemDb } from './workItemDb'

export interface SyncTimers {
  setTimeout(callback: () => void, delay: number): NodeJS.Timeout
  clearTimeout(timer: NodeJS.Timeout): void
}

export type NewAdoItem = WorkItemEdit & { type: WorkItemType; title: string; parentUid?: string }

/** A Board action (anything but text alone) is pushed this long after it's made. */
const FAST_PUSH_MS = 500

/**
 * How long text edits (title and bodies) wait, so a typing session is one
 * Azure DevOps revision: `quiet` with no further edit to the item, or `max`
 * after the first unsent one, whichever comes first.
 */
export const TEXT_PUSH_DELAYS = { quiet: 30_000, max: 120_000 }
export type PushDelays = typeof TEXT_PUSH_DELAYS

const textFields: ReadonlySet<string> = new Set<keyof Values>(['title', ...bodies])

/** The pushes scheduled for one Work Item, whichever fires first sending everything pending. */
interface Waiting {
  /** A draft's becomes the one Azure DevOps gives it, and its timers go on. */
  uid: string
  /** A Board action's debounce, a restart's first push, or a retry's backoff. */
  soon?: NodeJS.Timeout
  /** Text edits: reset by each one. */
  quiet?: NodeJS.Timeout
  /** Text edits: set by the first unsent one and never reset. */
  cap?: NodeJS.Timeout
}

interface Options {
  timers?: SyncTimers
  db: WorkItemDb
  ado: SyncClient
  now: () => Date
  changed: (event?: ApiEvents['workItems.sync.changed']) => void
  /** How long text edits wait before a push; `TEXT_PUSH_DELAYS` by default. */
  pushDelays?: PushDelays
}

export interface SyncRepo {
  repoKey: string
  config: RepoWorkItems
}

const labels: Record<keyof Values, string> = {
  parentUid: 'Parent', deleted: 'Deletion', title: 'Title', state: 'State', priority: 'Priority', storyPoints: 'Story points',
  tags: 'Tags', due: 'Due date', timeSpentMinutes: 'Time spent', description: 'Description',
  acceptanceCriteria: 'Acceptance criteria', reproSteps: 'Repro steps', customFields: 'Custom fields',
}

function userMessage(error: unknown) {
  let message = problemOf(error).message.replaceAll('Microsoft.VSTS.Scheduling.Effort', labels.storyPoints)
  for (const key of Object.keys(names) as (keyof typeof names)[]) message = message.replaceAll(names[key], labels[key])
  return message
}

/** `name` in `message` as a whole name, not part of a longer one: `Custom.Risk` isn't in `Custom.RiskLevel`. */
const named = (name: string) => new RegExp(`(?<![\\w.])${name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}(?!\\w)`, 'g')

const held = (change: QueuedChange) => change.lastError?.startsWith(CONFLICT)
const backoff = (attempts: number) => Math.min(120_000, 1000 * 2 ** attempts)

function worker({ db, ado, changed, now, timers = globalThis, pushDelays = TEXT_PUSH_DELAYS }: Options, repo: string, config: AdoConfig, userFor: (scope: AdoConfig) => Promise<string>) {
  const { org, project } = config
  const scope = { org, project }
  let closed = false

  // By project and area, not `repo`: another Workspace sharing the database may name this Repo differently.
  const owns = (item: StoredWorkItem) => ownsRow(config, repo, item)

  let lastPull: string | undefined
  let pullError: string | undefined
  let active: Promise<void> | undefined

  // Per worker, while the queue is shared by windows: with one owner per area (ADO #580) these timers are right.
  const waiting = new Map<string, Waiting>()

  function processOf() {
    const cached = db.processCache.get(org, project)
    if (!cached) throw new Error('Work Item types haven’t loaded from Azure DevOps yet.')
    return cached.process
  }

  /** For edits, which don't wait on the process: with none cached, no type's is known. */
  const knownProcess = () => db.processCache.get(org, project)?.process ?? { types: {} }

  /** The process, read now if `type`'s isn't cached: a row can't be sent or read back without it. */
  async function processFor(type: WorkItemType) {
    const cached = db.processCache.get(org, project)?.process
    if (cached && cached.types[type] !== undefined) return cached
    const process = await discoverProcess(ado, scope, () => closed)
    if (!closed) {
      db.processCache.set(org, project, process)
      changed({ uids: [] })
    }
    return process
  }

  /**
   * Takes due and Time spent out of the queue for a type now known to lack the
   * field: the sidecar, which has them, stays the source.
   */
  function settle(uid: string, type: WorkItemType, process: AdoProcess) {
    const info = process.types[type]
    if (!info) return
    for (const change of db.syncQueue.pending({ uid })) {
      const patch = change.patch as Patch
      const lacking = OPTIONAL_FIELDS.filter(([key]) => key in patch.values && !hasField(info.fields, names[key]))
      if (!lacking.length) continue
      for (const [key] of lacking) {
        delete patch.before[key]
        delete patch.values[key]
      }
      if (Object.keys(patch.values).length) db.syncQueue.replacePatch(change.id, patch)
      else db.syncQueue.dequeue(change.id)
    }
  }

  /** Azure DevOps has these now, or the edit is dropped: its field, not the sidecar, is the source. */
  function release(uid: string, keys: string[]) {
    const queued = db.syncQueue.pending({ uid }).map(c => (c.patch as Patch).values)
    for (const [key, kept] of OPTIONAL_FIELDS) {
      // A later edit still waiting keeps it.
      if (keys.includes(key) && !queued.some(values => key in values)) db.sidecar.set(uid, { [kept]: undefined })
    }
  }

  function pending() {
    const changes = new Map<string, QueuedChange>()
    for (const change of db.syncQueue.pending()) {
      const item = db.items.get(change.uid)
      if (item && owns(item) && !changes.has(change.uid)) changes.set(change.uid, change)
    }
    return changes
  }

  function status(): SyncStatus {
    const queue = pending()
    const failures = [...queue.values()].flatMap(({ uid, lastError }) =>
      lastError ? [{ uid, title: db.items.get(uid)!.title, reason: lastError }] : [])
    return { repoKey: repo, running: !!active, lastPull, pullError, pending: queue.size, failures }
  }

  function cancel(uid: string) {
    const wait = waiting.get(uid)
    if (!wait) return
    for (const timer of [wait.soon, wait.quiet, wait.cap]) if (timer) timers.clearTimeout(timer)
    waiting.delete(uid)
  }

  async function deliver(uid: string) {
    cancel(uid)
    await send(uid)
    return [db.resolveDraft(uid)]
  }

  function arm(wait: Waiting, slot: 'soon' | 'quiet' | 'cap', delay: number) {
    if (wait[slot]) timers.clearTimeout(wait[slot])
    const handle = timers.setTimeout(() => {
      void run(async () => {
        // Another edit may have reset the debounce while a pull was running.
        if (waiting.get(wait.uid) !== wait || wait[slot] !== handle) return []
        return deliver(wait.uid)
      })
    }, delay)
    wait[slot] = handle
  }

  function waitFor(uid: string) {
    const wait = waiting.get(uid) ?? { uid }
    waiting.set(uid, wait)
    return wait
  }

  function schedule(uid: string, delay = FAST_PUSH_MS) {
    arm(waitFor(uid), 'soon', delay)
  }

  function scheduleEdit(item: StoredWorkItem, values: Values) {
    const { uid } = item
    const fields = knownProcess().types[item.type]?.fields ?? []
    const text = (key: string) => textFields.has(key)
      || (key === 'customFields' && Object.keys(values.customFields!).every(ref => isLongText(fields, ref)))
    if (!Object.keys(values).every(text)) return schedule(uid)
    const wait = waitFor(uid)
    arm(wait, 'quiet', pushDelays.quiet)
    if (!wait.cap) arm(wait, 'cap', pushDelays.max)
  }

  function parentId(uid?: string | null) {
    if (!uid) return null
    const parent = db.items.get(uid)
    if (!parent || parent.deleted || uid !== adoUid(org, project, parent.remoteId)) throw new Error('Unknown Parent in this project.')
    if (parent.remoteId < 0) throw new Error('Waiting for the Parent to sync.')
    return parent.remoteId
  }

  function create(input: NewAdoItem) {
    const process = processOf()
    const { type, parentUid } = input
    if (!process.types[type]?.states.length) throw new Error(`No process information for ${type}.`)
    const { edit, local } = splitEdit(type, process, input)
    const remoteId = db.items.temporaryId()
    const uid = adoUid(org, project, remoteId)
    const state = input.state ?? process.types[type]!.states[0]!.name
    const at = now().toISOString()
    const item: StoredWorkItem = {
      uid, remoteId, repo, backend: 'ado', rev: 0, type, parentUid, title: input.title, state, tags: [], areaPath: config.areaPath ?? undefined,
      done: false, deleted: false, createdAt: at, updatedAt: at, description: '', acceptanceCriteria: '', reproSteps: '',
      bodyFormat: { description: 'Markdown', acceptanceCriteria: 'Markdown', reproSteps: 'Markdown' }, customFields: {},
    }
    apply(item, edit, process)
    const category = process.types[type]?.states.find(s => s.name === state)?.category
    local.queue ??= defaultQueue({ done: item.done, stateCategory: category ?? '', assignedToCurrentUser: config.filters.assignedToMe })
    db.transaction(() => {
      db.items.put(item)
      db.sidecar.set(uid, local)
      db.syncQueue.enqueue({ uid, op: 'create', patch: { before: {}, values: { ...edit, parentUid } } })
    })
    schedule(uid)
    changed({ uids: [uid] })
    return uid
  }

  function update(item: StoredWorkItem, input: WorkItemEdit) {
    const { edit, local } = splitEdit(item.type, knownProcess(), input, item)
    write(item, 'update', edit, local)
  }

  function purge(uid: string) {
    cancel(uid)
    db.transaction(() => {
      for (const change of db.syncQueue.pending({ uid })) db.syncQueue.dequeue(change.id)
      db.replaceParentUid(uid, null)
      db.items.remove(uid)
    })
  }

  function write(item: StoredWorkItem, op: SyncOp, values: Values, local: Sidecar = {}) {
    const { uid } = item
    if (op === 'delete' && item.remoteId < 0) {
      const draft = db.syncQueue.pending({ uid })[0]?.patch as Patch
      if (!draft.sent) {
        purge(uid)
        changed({ uids: [uid] })
        return
      }
    }
    const keys = Object.keys(values) as (keyof Values)[]
    const before: Values = Object.fromEntries(keys.filter(key => key !== 'customFields').map(key => [key, item[key] ?? null]))
    if (values.customFields) {
      before.customFields = Object.fromEntries(Object.keys(values.customFields).map(ref => [ref, item.customFields[ref] ?? null]))
    }
    // One kept in the sidecar too stays off the row until Azure DevOps has it.
    const kept = OPTIONAL_FIELDS.filter(([, side]) => local[side] !== undefined).map(([key]) => key as string)
    apply(item, Object.fromEntries(Object.entries(values).filter(([key]) => !kept.includes(key))), knownProcess())
    // A sidecar-only edit (rank, Queue, schedule) leaves the shared Work Item as it was.
    if (keys.length) item.updatedAt = now().toISOString()
    db.transaction(() => {
      db.items.put(item)
      db.sidecar.set(uid, local)
      if (keys.length) db.syncQueue.enqueue({ uid, op, baseRev: item.rev, patch: { before, values } })
    })
    if (keys.length) scheduleEdit(item, values)
    changed({ uids: [uid] })
  }

  function missing(uid: string) {
    const [first] = db.syncQueue.pending({ uid })
    if (first && first.lastError !== OUT_OF_SCOPE) db.syncQueue.failed(first.id, OUT_OF_SCOPE)
    db.items.markDeleted(uid)
  }

  async function latest(item: StoredWorkItem) {
    const [row] = await ado.getWorkItems(scope, [item.remoteId])
    if (closed) return
    return row && inArea(config, row) ? fromAdo(scope, repo, processOf(), row) : undefined
  }

  // The earliest before-image and latest edit for each field survive both
  // coalescing and restarts. Never compare against the optimistic row itself.
  function merge(remote: StoredWorkItem, acknowledged = false) {
    settle(remote.uid, remote.type, processOf())
    const changes = db.syncQueue.pending({ uid: remote.uid })
    if (changes.length) {
      const patches = changes.map(c => c.patch as Patch)
      const values = combine(patches.map(p => p.values))
      const before = combine(patches.map(p => p.before).reverse())
      const conflicts: string[] = []
      const drop: (keyof Values)[] = []
      const dropCustom: string[] = []
      const newer = !acknowledged && remote.rev > (changes[0]!.baseRev ?? 0)
      if (newer) {
        // Each Custom field is a field of its own here, named as the Tab labels it.
        const compare = (current: unknown, base: unknown, local: unknown) => {
          const [now, was, mine] = [current, base, local].map(value => JSON.stringify(value ?? null))
          return mine === now || mine === was ? 'drop' : now !== was ? 'conflict' : 'keep'
        }
        for (const key of Object.keys(before) as (keyof Values)[]) {
          if (key === 'customFields') continue
          const outcome = compare(remote[key], before[key], values[key])
          if (outcome === 'drop') drop.push(key)
          else if (outcome === 'conflict') conflicts.push(labels[key])
        }
        const definitions = processOf().types[remote.type]?.fields ?? []
        for (const [ref, base] of Object.entries(before.customFields ?? {})) {
          const outcome = compare(remote.customFields[ref], base, values.customFields?.[ref])
          if (outcome === 'drop') dropCustom.push(ref)
          else if (outcome === 'conflict') conflicts.push(definitions.find(field => field.referenceName === ref)?.name ?? ref)
        }
      }
      // Neither a converged value nor an edit undone locally should be
      // overwritten by a later retry of a different field.
      const prune = (patch: Values) => {
        for (const key of drop) delete patch[key]
        if (!patch.customFields) return
        for (const ref of dropCustom) delete patch.customFields[ref]
        if (!Object.keys(patch.customFields).length) delete patch.customFields
      }
      const touches = (patch: Values) => drop.some(key => key in patch) || dropCustom.some(ref => ref in (patch.customFields ?? {}))
      prune(values)
      let head: QueuedChange | undefined
      for (const change of changes) {
        const patch = change.patch as Patch
        if (touches(patch.values)) {
          prune(patch.before)
          prune(patch.values)
          if (!Object.keys(patch.values).length) {
            db.syncQueue.dequeue(change.id)
            continue
          }
          db.syncQueue.replacePatch(change.id, patch)
        }
        head ??= change
      }
      if (head) {
        let was = head.lastError?.split(THEN)[0]
        if (was === OUT_OF_SCOPE) {
          db.syncQueue.clearError(head.id)
          was = undefined
        }
        if (newer) {
          // Worked out afresh at every newer rev, so the banner names all that sending it would replace.
          const reason = values.deleted ? DELETE_CONFLICT : conflicts.length ? CONFLICT + conflicts.sort().join(', ') : undefined
          if (reason && reason !== was) db.syncQueue.failed(head.id, reason)
          // Azure DevOps went back to what the edit was made on: nothing is left to choose.
          else if (!reason && was?.startsWith(CONFLICT)) db.syncQueue.clearError(head.id)
        }
      }
      release(remote.uid, drop)
      // Nothing left to push: its timers, the cap among them, mustn't time the next edits.
      if (!head) cancel(remote.uid)
      apply(remote, values, processOf())
      db.syncQueue.rebase(remote.uid, remote.rev)
    }
    db.items.put(remote)
  }

  async function send(uid: string) {
    try {
      await push(uid)
    } catch (error) {
      if (!db.isOpen()) return
      const [first] = db.syncQueue.pending({ uid })
      if (!first) return
      db.syncQueue.failed(first.id, userMessage(error))
      if (!closed) schedule(uid, backoff(first.attempts + 1))
    }
  }

  async function createOrAdopt(item: StoredWorkItem, changes: QueuedChange[], fields: AdoFieldValues, values: Values, markdown: string[]) {
    const first = changes[0]!
    const patch = first.patch as Patch
    const token = patch.sent?.token ?? 'pm-draft:' + randomUUID()
    if (patch.sent) {
      const ids = await ado.queryIds(scope, draftQuery(token))
      if (closed) return
      const candidates = await ado.getWorkItems(scope, ids)
      if (closed) return
      const existing = candidates.find(candidate => tagsOf(candidate).includes(token))
      if (existing) {
        // Edits made after the POST still need to be sent under the new uid.
        const through = patch.sent.through
        changes.splice(changes.filter(c => c.id <= through).length)
        return existing
      }
      if (ids.length) throw new Error('Could not verify the previous create in Azure DevOps. Retry when it is readable.')
    }

    const info = processOf().types[item.type]
    const required = [names.title, names.tags, 'System.AreaPath']
    if (config.filters.assignedToMe) required.push('System.AssignedTo')
    for (const ref of required) {
      if (!info || !hasField(info.fields, ref)) throw new Error(`Cannot create a ${item.type} without ${ref}.`)
    }
    fields['System.AreaPath'] = config.areaPath
    if (config.filters.assignedToMe) fields['System.AssignedTo'] = await userFor(config)
    if (closed || !db.items.get(item.uid)) return
    for (const name of Object.keys(fields)) if (fields[name] === null) delete fields[name]
    const parent = parentId(values.parentUid)
    fields[names.tags] = [...(values.tags ?? []), token].join('; ')
    patch.sent = { token, through: changes.at(-1)!.id }
    db.syncQueue.replacePatch(first.id, patch)
    // Markdown for each multiline field it is created with, an html Custom field's too (ADO #698).
    return ado.createWorkItem(scope, info?.remoteType ?? item.type, { fields, markdown: markdown.filter(name => typeof fields[name] === 'string'), parentId: parent })
  }

  async function push(uid: string, retryConflict = true, explicit = false): Promise<void> {
    const [head] = db.syncQueue.pending({ uid })
    if (!head || (!explicit && held(head))) return
    const item = db.items.get(uid)!
    if (!owns(item)) return
    const process = await processFor(item.type)
    if (closed) return
    settle(uid, item.type, process)
    const queue = db.syncQueue.pending({ uid })
    const first = queue[0]
    if (!first) return
    // A field patch, a hierarchy change and a delete have separate REST
    // operations. Acknowledge just this consecutive group before the next.
    const changes = [first]
    for (const next of queue.slice(1)) {
      if (next.op !== first.op && !(first.op === 'create' && next.op === 'update')) break
      changes.push(next)
    }
    if (first.lastError?.startsWith(OUT_OF_SCOPE)) {
      const remote = await latest(item)
      if (!remote) return
      db.transaction(() => merge(remote))
      return push(uid, false)
    }
    const values = combine(changes.map(c => (c.patch as Patch).values))
    const fields = toAdo(values, item.type, process.types[item.type]?.fields ?? [])
    const markdown = markdownFieldsOf(item, fields, process.types[item.type]?.fields ?? [])
    let row
    try {
      if (first.op === 'delete') {
        // DELETE cannot carry a JSON Patch rev test. Read immediately before
        // deleting and require a deliberate Retry after a newer revision.
        const remote = await latest(item)
        if (closed) return
        if (!remote) return missing(uid)
        if (remote.rev > (first.baseRev ?? 0) && !(explicit && first.lastError?.startsWith(DELETE_CONFLICT))) {
          db.transaction(() => merge(remote))
          return
        }
        await ado.deleteWorkItem(scope, item.remoteId)
        if (db.isOpen()) purge(uid)
        return
      } else if (first.op === 'reparent') {
        row = await ado.setParent(scope, item.remoteId, parentId(values.parentUid), first.baseRev)
      } else if (first.op === 'create') {
        row = await createOrAdopt(item, changes, fields, values, markdown)
        if (!row) return
      } else {
        row = await ado.updateWorkItem(scope, item.remoteId, { rev: first.baseRev, fields, markdown })
      }
    } catch (error) {
      const conflicted = error instanceof AzError && error.kind === 'conflict'
      if (!conflicted && !closed) throw await refused(item.type, values, error)
      if (closed || !retryConflict || !conflicted) throw error
      const remote = await latest(item)
      if (closed) return
      if (!remote) return missing(uid)
      db.transaction(() => merge(remote))
      return push(uid, false)
    }
    if (!db.isOpen()) return
    const result = fromAdo(scope, repo, process, row)
    if (!result) throw new Error('Azure DevOps returned an unsupported Work Item type.')
    db.transaction(() => {
      for (const c of changes) db.syncQueue.dequeue(c.id)
      if (first.op === 'create') db.rekey(uid, result)
      merge(result, true)
      release(result.uid, changes.flatMap(c => Object.keys((c.patch as Patch).values)))
    })
    if (first.op === 'create') changed({ rekeyed: { from: uid, to: result.uid, repo } })
    if (closed) return
    if (first.op === 'create') {
      // Edits made while the request was out keep their own timers, under the new uid.
      const wait = waiting.get(uid)
      if (wait) {
        waiting.delete(uid)
        wait.uid = result.uid
        waiting.set(result.uid, wait)
      }
      // What was queued before the request and didn't go with it follows at once.
      const unsent = db.syncQueue.pending({ uid: result.uid }).length
      if (unsent && !wait?.soon && (!wait || queue.length > changes.length)) schedule(result.uid)
    } else if (queue.length > changes.length && !waiting.get(uid)?.soon) {
      await push(uid)
    }
  }

  /**
   * A push Azure DevOps refused, its message naming the patch's Custom fields
   * by display name (spec §10). One that names any of them, by either name,
   * failed on a field that may have been removed, retyped or made read-only,
   * so the definitions are read again for the Tab to show. The patch is never
   * trimmed: Azure DevOps refuses all of it, so it all waits for Retry or Revert.
   */
  async function refused(type: WorkItemType, values: Values, error: unknown) {
    if (!values.customFields || !(error instanceof AzError) || error.kind !== 'other') return error
    const definitions = knownProcess().types[type]?.fields ?? []
    let mentioned = false
    let message = error.message
    for (const ref of Object.keys(values.customFields)) {
      const name = definitions.find(field => field.referenceName === ref)?.name
      if (named(ref).test(message)) {
        mentioned = true
        if (name) message = message.replace(named(ref), () => name)
      } else if (name && named(name).test(message)) mentioned = true
    }
    if (!mentioned) return error
    try {
      const process = await discoverProcess(ado, scope, () => closed)
      if (!closed) {
        db.processCache.set(org, project, process)
        changed({ uids: [] })
      }
    } catch {
      // The refusal is what the sync panel shows; the next Sync reads them again.
    }
    return new AzError(error.kind, message, error.detail)
  }

  async function revert(uid: string): Promise<string[]> {
    const changes = db.syncQueue.pending({ uid })
    if (!changes.length) return []
    const item = db.items.get(uid)!
    if (item.remoteId < 0) {
      purge(uid)
      return [uid]
    }
    await processFor(item.type)
    if (closed) return []
    const remote = await latest(item)
    if (closed) return []
    if (db.syncQueue.pending({ uid }).length === changes.length) cancel(uid)
    db.transaction(() => {
      for (const change of changes) db.syncQueue.dequeue(change.id)
      if (remote) merge(remote, true)
      else db.items.markDeleted(uid)
      release(uid, changes.flatMap(c => Object.keys((c.patch as Patch).values)))
    })
    return [uid]
  }

  async function pull(refresh: boolean): Promise<string[]> {
    // A type missing from the cache would be left out of the query, and its rows taken as gone.
    const known = db.processCache.get(org, project)?.process
    const cached = !refresh && known && WORK_ITEM_TYPES.every(type => known.types[type] !== undefined) && known
    const process = cached || await discoverProcess(ado, scope, () => closed)
    if (closed) return []
    if (!cached) {
      db.processCache.set(org, project, process)
      changed({ uids: [] })
    }
    const ids = new Set(await ado.queryIds(scope, query(config, process)))
    if (closed) return []
    // Recheck disappearances by ID. A row can fall out of WIQL just by aging
    // overnight. Only previously visible or pending rows need this extra read.
    const queued = pending()
    const previous = db.items.list({ prefix: adoPrefix(org, project), includeDeleted: true, includeFiltered: true })
      .filter(i => owns(i) && i.remoteId > 0 && ((!i.deleted && !i.filtered) || queued.has(i.uid)))
    const requested = new Set([...ids, ...previous.map(i => i.remoteId)])
    const rows = await ado.getWorkItems(scope, [...requested])
    if (closed) return []
    const needsUser = rows.some(row => row.fields['System.AssignedTo'] && inArea(config, row) && !db.sidecar.has(adoUid(org, project, row.id)))
    const user = needsUser ? await userFor(config) : undefined
    if (closed) return []
    const touched = new Set<string>()
    db.transaction(() => {
      const present = new Set<number>()
      for (const row of rows) {
        const item = fromAdo(scope, repo, process, row)
        if (!item || !inArea(config, row)) continue
        present.add(row.id)
        item.filtered = !ids.has(row.id)
        const before = db.items.get(item.uid)
        const beforeQueue = db.syncQueue.pending({ uid: item.uid }).map(c => c.lastError)
        merge(item)
        const after = db.items.get(item.uid)
        const afterQueue = db.syncQueue.pending({ uid: item.uid }).map(c => c.lastError)
        if (!before || JSON.stringify(before) !== JSON.stringify(after) || JSON.stringify(beforeQueue) !== JSON.stringify(afterQueue)) {
          touched.add(item.uid)
        }
        // What this pull stopped holding (back in scope, or a conflict undone) goes now.
        if (beforeQueue[0]?.startsWith(CONFLICT) && afterQueue.length && !afterQueue[0]?.startsWith(CONFLICT)) schedule(item.uid)
        if (!db.sidecar.has(item.uid)) {
          const assigned = row.fields['System.AssignedTo'] as { uniqueName?: string } | undefined
          const state = process.types[item.type]?.states.find(s => s.name === item.state)
          const queue = defaultQueue({
            done: item.done,
            stateCategory: state?.category ?? '',
            assignedToCurrentUser: !!user && assigned?.uniqueName?.toLowerCase() === user.toLowerCase(),
          })
          db.sidecar.set(item.uid, { queue })
        }
      }
      for (const item of previous) {
        const current = db.items.get(item.uid)
        if (!present.has(item.remoteId) && !ids.has(item.remoteId) && current && owns(current)) {
          missing(item.uid)
          touched.add(item.uid)
        }
      }
    })
    // What waited for the process to say whether it has the field goes now.
    if (!cached) {
      for (const [uid, change] of pending()) {
        const waits = db.syncQueue.pending({ uid }).some(c => OPTIONAL_FIELDS.some(([key]) => key in (c.patch as Patch).values))
        if (waits && !held(change)) schedule(uid)
      }
    }
    lastPull = now().toISOString()
    pullError = undefined
    return [...touched]
  }

  // All network activity for this Repo runs in sequence. Optimistic writes
  // stay synchronous and can append changes while a request is in flight.
  async function run(job: () => Promise<string[] | void>, action?: { uid: string; retry: boolean }) {
    while (active) await active
    if (closed) return
    // The serialization barrier always resolves. Only the requesting IPC
    // caller gets the rejection, so the next job can still run.
    let failure: Error | undefined
    let touched: string[] = []
    active = job().then(uids => {
      if (uids) touched = uids
    }).catch(error => {
      if (!action) {
        pullError = userMessage(error)
        return
      }
      const message = userMessage(error)
      failure = new Error(message)
      if (!db.isOpen()) return
      const [first] = db.syncQueue.pending({ uid: action.uid })
      if (!first) return
      const reason = held(first) ? first.lastError!.split(THEN)[0] + THEN + message : message
      db.syncQueue.failed(first.id, reason)
      touched = [action.uid]
      if (!closed && action.retry && !held(first)) schedule(action.uid, backoff(first.attempts + 1))
    }).finally(() => {
      active = undefined
      if (!closed) changed({ uids: touched })
    })
    changed({ uids: [] })
    await active
    if (failure) throw failure
  }
  function poll() {
    if (!active) void run(() => pull(false))
    timer = timers.setTimeout(poll, 120_000)
  }
  /** For each item a flush is sending, the last change it was asked for, so asking again adds nothing. */
  const flushing = new Map<string, number>()
  // What is left to send is what the queue holds, whatever timers it has or hasn't: all but a held change.
  function flush(uid?: string) {
    for (const [id, change] of pending()) {
      if ((uid !== undefined && id !== uid) || held(change)) continue
      const last = db.syncQueue.pending({ uid: id }).at(-1)!.id
      if (flushing.get(id) === last) continue
      flushing.set(id, last)
      cancel(id)
      db.syncQueue.resetAttempts(id)
      void run(async () => {
        try {
          // A draft may be given its ID while this waits its turn.
          return await deliver(db.resolveDraft(id))
        } finally {
          flushing.delete(id)
        }
      })
    }
  }
  for (const [uid, change] of pending()) {
    if (!held(change)) schedule(uid, change.attempts ? backoff(change.attempts) : FAST_PUSH_MS)
  }
  let timer = timers.setTimeout(poll, 120_000)
  return {
    revert: (uid: string) => run(() => revert(uid), { uid, retry: false }),
    retry: (uid: string) => run(async () => {
      cancel(uid)
      await push(uid, true, true)
      return [db.resolveDraft(uid)]
    }, { uid, retry: true }),
    key: JSON.stringify(config),
    settled: () => active,
    pull: () => run(() => pull(true)), status, owns, update, create, write, flush,
    close() {
      closed = true
      timers.clearTimeout(timer)
      for (const uid of [...waiting.keys()]) cancel(uid)
      return active
    },
  }
}

// A closed window can still have an ADO request in flight when the same
// Workspace is reopened in a different window sharing its SQLite connection.
const retiringByDb = new WeakMap<WorkItemDb, Map<Promise<void>, string>>()

/**
 * One Workspace. Opening starts the first pull and resumes persisted changes.
 * Reads stay on WorkItemDb. A create returns the draft uid immediately, and
 * changed() tells views to re-read after a push (including a change of uid).
 */
export function createWorkItemSync(options: Options) {
  const workers = new Map<string, ReturnType<typeof worker>>()
  const users = new Map<string, Promise<string>>()
  function userFor({ org, project }: AdoConfig) {
    const key = org.toLowerCase()
    const cached = users.get(key)
    if (cached) return cached
    const result = options.ado.currentUser({ org, project }).catch(error => {
      if (users.get(key) === result) users.delete(key)
      throw error
    })
    users.set(key, result)
    return result
  }
  let generation = 0
  const retiring = retiringByDb.get(options.db) ?? new Map<Promise<void>, string>()
  retiringByDb.set(options.db, retiring)

  function retire(repo: string) {
    const active = workers.get(repo)?.close()
    workers.delete(repo)
    if (active) {
      retiring.set(active, repo)
      void active.finally(() => retiring.delete(active))
    }
  }

  function close() {
    generation++
    users.clear()
    for (const repo of workers.keys()) retire(repo)
  }

  async function open(repos: SyncRepo[]) {
    const opening = ++generation
    const desired = adoScopes(repos)
    for (const [repo, current] of workers) {
      if (current.key !== JSON.stringify(desired.get(repo))) retire(repo)
    }
    // A retiring worker can still acknowledge a POST. Wait before reading
    // persisted drafts, even if another settings edit arrives in the meantime.
    const previous = [...retiring].filter(([, repo]) => desired.has(repo))
    if (previous.length) await Promise.all(previous.map(([active]) => active))
    if (opening !== generation) return
    await Promise.all([...desired].map(([repo, config]) => {
      const current = workers.get(repo)
      if (current) return current.settled()
      const created = worker(options, repo, config, userFor)
      workers.set(repo, created)
      return created.pull()
    }))
  }

  function target(uid: string) {
    const item = options.db.items.get(uid)
    const w = item && [...workers.values()].find(candidate => candidate.owns(item))
    if (!item || !w) throw new Error('Work Item outside this Workspace.')
    return { item, w }
  }
  /** Pushes what is queued for the item named, or for every item, without waiting out its delays or backoff. */
  function flush(uid?: string) {
    const current = uid === undefined ? undefined : options.db.resolveDraft(uid)
    for (const w of workers.values()) w.flush(current)
  }
  async function syncNow() {
    const pulls = [...workers.values()].map(w => w.pull())
    // Queued behind the pulls, so what is pending is checked against what they found before it's pushed.
    flush()
    await Promise.all(pulls)
  }
  return {
    open,
    create(repoKey: string, input: NewAdoItem) {
      const w = workers.get(repoKey)
      if (!w) throw new Error('No ADO backend for this Repo.')
      return w.create(input)
    },
    update(uid: string, edit: WorkItemEdit) {
      const { item, w } = target(uid)
      w.update(item, edit)
    },
    reparent(uid: string, parentUid: string | null) {
      const { item, w } = target(uid)
      w.write(item, 'reparent', { parentUid })
    },
    delete(uid: string) {
      const { item, w } = target(uid)
      w.write(item, 'delete', { deleted: true })
    },
    revert: (uid: string) => target(uid).w.revert(uid),
    retry: (uid: string) => target(uid).w.retry(uid),
    status: () => [...workers.values()].map(w => w.status()),
    flush, syncNow, close,
  }
}
