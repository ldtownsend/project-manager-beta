import { mkdirSync } from 'node:fs'
import { dirname } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import type { AdoFieldDefinition } from '../shared/ado'
import { decodeAdoAngles } from '../shared/adoMarkdown.mjs'
import { slugify, type CalendarLink, type Queue, type WorkItemType } from '../shared/workItems'

/**
 * The per-machine Work Items database, `userData/work-items.db` (ADR 0011,
 * section 2 of docs/specs/ado-work-items-backend.md). It holds Local Repos'
 * Work Items and the cache of Azure DevOps ones in one table, the fields that
 * stay with this user and are never pushed (the sidecar), the changes still
 * to push to Azure DevOps (the sync queue), and each ADO project's process
 * (its States and fields), cached.
 */

export const WORK_ITEMS_DB_FILE = 'work-items.db'

/** Where a Work Item is kept: Azure DevOps (cached here) or only here. */
export type WorkItemBackend = 'ado' | 'local'

/**
 * Which multiline fields hold HTML, as legacy ADO Work Items do; Markdown when
 * absent. The bodies by name, and html Custom fields by reference name (ADO #698).
 */
export type BodyFormat = Partial<Record<'description' | 'acceptanceCriteria' | 'reproSteps', 'Markdown' | 'HTML'>> & {
  [ref: string]: 'Markdown' | 'HTML' | undefined
}

/** A Local Work Item's uid: its Repo and ID. */
export function localUid(repo: string, id: number): string {
  return `local:${repo}:${id}`
}

/** An Azure DevOps Work Item's uid: its org, project and ID, as ADO numbers Work Items per org. */
export function adoUid(org: string, project: string, id: number): string {
  return adoPrefix(org, project) + id
}

/** What every uid of an Azure DevOps project's Work Items starts with. */
export function adoPrefix(org: string, project: string): string {
  return `ado:${org}|${project}|`
}

/** A row of `work_items`: one Work Item, Local or cached from Azure DevOps. */
export interface StoredWorkItem {
  uid: string
  repo: string
  backend: WorkItemBackend
  /** ADO System.Id (negative until created) or the Local Repo’s own number. */
  remoteId: number
  /** ADO's `System.Rev` when last pulled or pushed; 0 for a Local Work Item. */
  rev: number
  type: WorkItemType
  title: string
  state: string
  /** Whether its State counts as finished. */
  done: boolean
  parentUid?: string
  /** 1 (highest) to 4. */
  priority?: number
  storyPoints?: number
  tags: string[]
  /** `YYYY-MM-DD`, ADO's DueDate. */
  due?: string
  /** Whole minutes; ADO's CompletedWork in hours. */
  timeSpentMinutes?: number
  createdAt: string
  updatedAt: string
  description: string
  acceptanceCriteria: string
  reproSteps: string
  bodyFormat: BodyFormat
  /** A pending deletion or a disappearance on pull. Successful DELETE purges the row. */
  deleted: boolean
  /** Outside the current pull filters, retained with its sidecar. */
  filtered?: boolean
  /**
   * An ADO Work Item's `System.AreaPath`, as last pulled (or its Repo's, for a
   * draft). Which Repo shows it goes by this, with its (org, project), never
   * by `repo`: Workspaces sharing the database name the same Repo differently.
   */
  areaPath?: string
  /**
   * Its Custom fields (ADR 0016): every field Azure DevOps returned that the app
   * doesn't model, by reference name, exactly as returned (identities as
   * objects, dates as ISO strings). What may be shown is decided where they're
   * shown. `{}` for a Local Work Item and a draft.
   */
  customFields: Record<string, unknown>
}

/**
 * A Work Item's fields that stay with this user, never pushed to Azure DevOps
 * (ADR 0011): its Queue, its place in a Board Column, when it's scheduled and
 * the calendar event it's on, and its due day and time spent when the ADO type
 * has no DueDate or CompletedWork. Absent when unset.
 */
export interface Sidecar {
  queue?: Queue
  rank?: number
  /** `YYYY-MM-DD` or `YYYY-MM-DDTHH:MM`. */
  scheduled?: string
  calendar?: CalendarLink
  /** `YYYY-MM-DD`, kept here when the ADO type has no `Microsoft.VSTS.Scheduling.DueDate`. */
  dueLocal?: string
  /** Whole minutes, kept here when the ADO type has no `Microsoft.VSTS.Scheduling.CompletedWork`. */
  timeSpentLocal?: number
}

/** What a queued change does to the ADO Work Item. */
export type SyncOp = 'create' | 'update' | 'reparent' | 'delete'

/** A change made here and not yet pushed to Azure DevOps: a row of `sync_queue`. */
export interface QueuedChange {
  id: number
  uid: string
  op: SyncOp
  /** What to push: the sync engine's own JSON, such as an ADO JSON Patch. */
  patch: unknown
  /** The `System.Rev` the change was made against, for conflict checks; absent for a create. */
  baseRev?: number
  /** How many pushes of it have failed. */
  attempts: number
  /** Why the last push failed. */
  lastError?: string
  createdAt: string
  updatedAt: string
}

/** One of an ADO process's States for a Work Item type; done when its category is `Completed` (ADR 0009). */
export interface AdoProcessState {
  name: string
  category: string
  done: boolean
}

/**
 * An ADO project's process as the app needs it, per Work Item type: its
 * States, in order, and the definitions of the fields the type has (spec §4,
 * ADR 0016). From those the sync tells whether it has
 * `Microsoft.VSTS.Scheduling.DueDate` and `Microsoft.VSTS.Scheduling.CompletedWork`
 * or must keep those in the sidecar, and the window how to show a Custom field.
 */
export interface AdoProcess {
  types: Partial<Record<WorkItemType, { remoteType?: string; states: AdoProcessState[]; fields: AdoFieldDefinition[] } | null>>
}

/**
 * A process as cached, in today's shape. Before ADO #693 a type's `fields`
 * were reference names only: each becomes a definition that says no more than
 * that the type has it (`unknown` type). The next refresh, which opening a
 * Repo's sync always does, replaces it.
 */
function cachedProcess(json: string): AdoProcess {
  const process = JSON.parse(json) as { types: Record<string, { fields?: (AdoFieldDefinition | string)[] } | null> }
  for (const info of Object.values(process.types)) {
    if (!info) continue
    info.fields = (info.fields ?? []).map(field => {
      if (typeof field !== 'string') return field
      return {
        referenceName: field, name: field, type: 'unknown', readOnly: false, isIdentity: false, isPicklist: false,
        picklistId: null, alwaysRequired: false, defaultValue: null, allowedValues: [], suggested: false,
      }
    })
  }
  return process as unknown as AdoProcess
}

const SCHEMA_VERSION = 8

/** A multiline field, as a queued patch names it, and its column. */
const BODY_COLUMNS = [['description', 'description'], ['acceptanceCriteria', 'acceptance_criteria'], ['reproSteps', 'repro_steps']] as const

/**
 * Version 7. The builds before it decoded only `&quot;` and `&amp;` of what Azure
 * DevOps stores, leaving `&lt;` and `&gt;` in cached Markdown and queued edits.
 * A queued before-image holding them never equals what a pull now reads (a false
 * conflict), and pushing such a value would send the entities as text. Run once:
 * entity text written from here on is meant.
 */
function decodeLegacyAngles(db: DatabaseSync) {
  // By uid and field: whether the text first edited held them. One typed into text that didn't is meant.
  const held = new Map<string, boolean>()
  /** What each queued field was last set to, which its cached row shows. */
  const latest = new Map<string, string>()
  const replace = db.prepare('UPDATE sync_queue SET patch_json = ? WHERE id = ?')
  for (const change of db.prepare('SELECT id, uid, patch_json FROM sync_queue ORDER BY id').all()) {
    const patch = JSON.parse(change.patch_json as string) as { before?: Record<string, unknown>; values?: Record<string, unknown> }
    for (const [key] of BODY_COLUMNS) {
      const value = patch.values?.[key]
      if (typeof value !== 'string') continue
      const field = `${change.uid as string} ${key}`
      const before = patch.before?.[key]
      // HTML starts with a tag: its entities are the markup's own.
      if (!held.has(field)) held.set(field, typeof before === 'string' && !before.startsWith('<') && decodeAdoAngles(before) !== before)
      if (held.get(field)) {
        patch.values![key] = decodeAdoAngles(value)
        if (typeof before === 'string') patch.before![key] = decodeAdoAngles(before)
      }
      latest.set(field, patch.values![key] as string)
    }
    replace.run(JSON.stringify(patch), change.id!)
  }

  // A draft's text (a negative ID) was all typed here.
  for (const row of db.prepare("SELECT * FROM work_items WHERE backend = 'ado' AND remote_id > 0").all()) {
    const format = JSON.parse(row.body_format_json as string) as BodyFormat
    for (const [key, column] of BODY_COLUMNS) {
      if (format[key] === 'HTML') continue
      const text = latest.get(`${row.uid as string} ${key}`) ?? decodeAdoAngles(row[column] as string)
      if (text !== row[column]) db.prepare(`UPDATE work_items SET ${column} = ? WHERE uid = ?`).run(text, row.uid!)
    }
  }
}

/** Each step takes the database from the version before it to its own: index 0 makes version 1. */
const MIGRATIONS: (string | ((db: DatabaseSync) => void))[] = [
  `
  CREATE TABLE work_items (
    uid TEXT PRIMARY KEY,
    repo TEXT NOT NULL,
    backend TEXT NOT NULL CHECK (backend IN ('ado', 'local')),
    remote_id INTEGER NOT NULL,
    rev INTEGER NOT NULL DEFAULT 0,
    type TEXT NOT NULL CHECK (type IN ('Epic', 'Feature', 'User Story', 'Bug', 'Issue')),
    title TEXT NOT NULL,
    state TEXT NOT NULL,
    done INTEGER NOT NULL DEFAULT 0,
    parent_uid TEXT,
    priority INTEGER CHECK (priority BETWEEN 1 AND 4),
    story_points REAL,
    tags_json TEXT NOT NULL DEFAULT '[]',
    due TEXT,
    time_spent_minutes INTEGER,
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL,
    description TEXT NOT NULL DEFAULT '',
    acceptance_criteria TEXT NOT NULL DEFAULT '',
    repro_steps TEXT NOT NULL DEFAULT '',
    body_format_json TEXT NOT NULL DEFAULT '{}',
    deleted INTEGER NOT NULL DEFAULT 0
  );
  CREATE INDEX work_items_repo ON work_items (repo);
  CREATE INDEX work_items_parent ON work_items (parent_uid);

  CREATE TABLE work_item_sidecar (
    uid TEXT PRIMARY KEY REFERENCES work_items (uid) ON DELETE CASCADE,
    queue TEXT CHECK (queue IN ('Backlog', 'Active', 'Archive')),
    rank REAL,
    scheduled TEXT,
    calendar_json TEXT,
    due_local TEXT,
    time_spent_local INTEGER
  );

  CREATE TABLE sync_queue (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    uid TEXT NOT NULL,
    op TEXT NOT NULL CHECK (op IN ('create', 'update', 'reparent', 'delete')),
    patch_json TEXT NOT NULL,
    base_rev INTEGER,
    attempts INTEGER NOT NULL DEFAULT 0,
    last_error TEXT,
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL
  );
  CREATE INDEX sync_queue_uid ON sync_queue (uid);

  CREATE TABLE ado_process_cache (
    org TEXT NOT NULL,
    project TEXT NOT NULL,
    process_json TEXT NOT NULL,
    fetched_at TEXT NOT NULL,
    PRIMARY KEY (org, project)
  );
  `,
  'ALTER TABLE work_items ADD COLUMN filtered INTEGER NOT NULL DEFAULT 0',
  `CREATE TABLE draft_ids (lowest INTEGER NOT NULL);
   INSERT INTO draft_ids SELECT COALESCE(min(remote_id), 0) FROM work_items WHERE remote_id < 0;`,
  `CREATE TABLE IF NOT EXISTS draft_aliases (draft TEXT PRIMARY KEY, uid TEXT NOT NULL);
   CREATE TABLE IF NOT EXISTS import_decisions (repo TEXT PRIMARY KEY);`,
  'ALTER TABLE work_items ADD COLUMN area_path TEXT',
  `CREATE TABLE IF NOT EXISTS work_item_slugs (
    uid TEXT NOT NULL REFERENCES work_items (uid) ON DELETE CASCADE,
    slug TEXT NOT NULL,
    PRIMARY KEY (uid, slug)
  );`,
  decodeLegacyAngles,
  // ADR 0016. No backfill: a pull rewrites every row, so the first sync after this fills it.
  "ALTER TABLE work_items ADD COLUMN custom_fields_json TEXT NOT NULL DEFAULT '{}'",
]

export interface WorkItemDbOptions {
  /** The clock for the sync queue's and process cache's stamps (CODING_STANDARDS.md). */
  now?: () => Date
}

type Row = Record<string, unknown>

const optional = <T>(value: unknown): T | undefined => (value === null || value === undefined ? undefined : (value as T))

function rowToItem(row: Row): StoredWorkItem {
  const item: StoredWorkItem = {
    uid: row.uid as string,
    repo: row.repo as string,
    backend: row.backend as WorkItemBackend,
    remoteId: Number(row.remote_id),
    rev: Number(row.rev),
    type: row.type as WorkItemType,
    title: row.title as string,
    state: row.state as string,
    done: row.done === 1,
    tags: JSON.parse(row.tags_json as string) as string[],
    createdAt: row.created_at as string,
    updatedAt: row.updated_at as string,
    description: row.description as string,
    acceptanceCriteria: row.acceptance_criteria as string,
    reproSteps: row.repro_steps as string,
    bodyFormat: JSON.parse(row.body_format_json as string) as BodyFormat,
    customFields: JSON.parse(row.custom_fields_json as string) as Record<string, unknown>,
    deleted: row.deleted === 1,
  }
  if (row.filtered === 1) item.filtered = true
  const areaPath = optional<string>(row.area_path)
  if (areaPath !== undefined) item.areaPath = areaPath
  const parentUid = optional<string>(row.parent_uid)
  const priority = optional<number>(row.priority)
  const storyPoints = optional<number>(row.story_points)
  const due = optional<string>(row.due)
  const timeSpent = optional<number>(row.time_spent_minutes)
  if (parentUid !== undefined) item.parentUid = parentUid
  if (priority !== undefined) item.priority = Number(priority)
  if (storyPoints !== undefined) item.storyPoints = Number(storyPoints)
  if (due !== undefined) item.due = due
  if (timeSpent !== undefined) item.timeSpentMinutes = Number(timeSpent)
  return item
}

function rowToSidecar(row: Row): Sidecar {
  const sidecar: Sidecar = {}
  const queue = optional<Queue>(row.queue)
  const rank = optional<number>(row.rank)
  const scheduled = optional<string>(row.scheduled)
  const calendar = optional<string>(row.calendar_json)
  const dueLocal = optional<string>(row.due_local)
  const timeSpentLocal = optional<number>(row.time_spent_local)
  if (queue !== undefined) sidecar.queue = queue
  if (rank !== undefined) sidecar.rank = Number(rank)
  if (scheduled !== undefined) sidecar.scheduled = scheduled
  if (calendar !== undefined) sidecar.calendar = JSON.parse(calendar) as CalendarLink
  if (dueLocal !== undefined) sidecar.dueLocal = dueLocal
  if (timeSpentLocal !== undefined) sidecar.timeSpentLocal = Number(timeSpentLocal)
  return sidecar
}

function rowToChange(row: Row): QueuedChange {
  const change: QueuedChange = {
    id: Number(row.id),
    uid: row.uid as string,
    op: row.op as SyncOp,
    patch: JSON.parse(row.patch_json as string) as unknown,
    attempts: Number(row.attempts),
    createdAt: row.created_at as string,
    updatedAt: row.updated_at as string,
  }
  const baseRev = optional<number>(row.base_rev)
  const lastError = optional<string>(row.last_error)
  if (baseRev !== undefined) change.baseRev = Number(baseRev)
  if (lastError !== undefined) change.lastError = lastError
  return change
}

/** Brings the database's schema up to date, one migration at a time, each in its own transaction. */
function migrate(db: DatabaseSync) {
  const { user_version: current } = db.prepare('PRAGMA user_version').get() as { user_version: number }
  if (current > SCHEMA_VERSION) {
    throw new Error(`work-items.db is at schema version ${current}, newer than this app's ${SCHEMA_VERSION}: it was opened by a newer Project Manager.`)
  }
  for (let version = current; version < SCHEMA_VERSION; version++) {
    db.exec('BEGIN')
    try {
      const step = MIGRATIONS[version]!
      if (typeof step === 'string') db.exec(step)
      else step(db)
      db.exec(`PRAGMA user_version = ${version + 1}`)
      db.exec('COMMIT')
    } catch (error) {
      db.exec('ROLLBACK')
      throw error
    }
  }
}

/**
 * Opens (making it, and its folder, when absent) the Work Items database at
 * `file` and brings its schema up to date. Synchronous, as `node:sqlite` is:
 * each call is a local disk read or write.
 */
export function openWorkItemDb(file: string, options: WorkItemDbOptions = {}) {
  const now = options.now ?? (() => new Date())
  mkdirSync(dirname(file), { recursive: true })
  const db = new DatabaseSync(file)
  try {
    db.exec('PRAGMA journal_mode = WAL; PRAGMA foreign_keys = ON;')
    migrate(db)
  } catch (error) {
    db.close()
    throw error
  }

  const putItem = db.prepare(`
    INSERT INTO work_items (uid, repo, backend, remote_id, rev, type, title, state, done, parent_uid, priority, story_points,
      tags_json, due, time_spent_minutes, created_at, updated_at, description, acceptance_criteria, repro_steps, body_format_json, deleted, filtered, area_path, custom_fields_json)
    VALUES (:uid, :repo, :backend, :remote_id, :rev, :type, :title, :state, :done, :parent_uid, :priority, :story_points,
      :tags_json, :due, :time_spent_minutes, :created_at, :updated_at, :description, :acceptance_criteria, :repro_steps, :body_format_json, :deleted, :filtered, :area_path, :custom_fields_json)
    ON CONFLICT (uid) DO UPDATE SET repo = excluded.repo, backend = excluded.backend, remote_id = excluded.remote_id, rev = excluded.rev,
      type = excluded.type, title = excluded.title, state = excluded.state, done = excluded.done, parent_uid = excluded.parent_uid,
      priority = excluded.priority, story_points = excluded.story_points, tags_json = excluded.tags_json, due = excluded.due,
      time_spent_minutes = excluded.time_spent_minutes, created_at = excluded.created_at, updated_at = excluded.updated_at,
      description = excluded.description, acceptance_criteria = excluded.acceptance_criteria, repro_steps = excluded.repro_steps,
      body_format_json = excluded.body_format_json, deleted = excluded.deleted, filtered = excluded.filtered,
      area_path = excluded.area_path, custom_fields_json = excluded.custom_fields_json`)
  const getItem = db.prepare('SELECT * FROM work_items WHERE uid = ?')
  const childrenOf = db.prepare('SELECT * FROM work_items WHERE parent_uid = ? AND deleted = 0 AND filtered = 0 ORDER BY remote_id')
  const listAll = db.prepare('SELECT * FROM work_items WHERE (:repo IS NULL OR repo = :repo) AND (:prefix IS NULL OR substr(uid, 1, length(:prefix)) = :prefix) AND (:deleted = 1 OR deleted = 0) AND (:filtered = 1 OR filtered = 0) ORDER BY repo, remote_id')
  const markDeleted = db.prepare('UPDATE work_items SET deleted = 1 WHERE uid = ?')
  const removeItem = db.prepare('DELETE FROM work_items WHERE uid = ?')
  const enqueue = db.prepare(`
    INSERT INTO sync_queue (uid, op, patch_json, base_rev, created_at, updated_at)
    VALUES (:uid, :op, :patch_json, :base_rev, :at, :at)`)
  const pendingChanges = db.prepare('SELECT * FROM sync_queue WHERE (:uid IS NULL OR uid = :uid) ORDER BY id')
  const failChange = db.prepare('UPDATE sync_queue SET attempts = attempts + 1, last_error = :error, updated_at = :at WHERE id = :id')
  const dequeue = db.prepare('DELETE FROM sync_queue WHERE id = ?')
  const getProcess = db.prepare('SELECT process_json, fetched_at FROM ado_process_cache WHERE org = ? AND project = ?')
  const putProcess = db.prepare(`
    INSERT INTO ado_process_cache (org, project, process_json, fetched_at) VALUES (:org, :project, :process_json, :at)
    ON CONFLICT (org, project) DO UPDATE SET process_json = excluded.process_json, fetched_at = excluded.fetched_at`)
  const getSidecar = db.prepare('SELECT * FROM work_item_sidecar WHERE uid = ?')
  const addSlug = db.prepare('INSERT OR IGNORE INTO work_item_slugs (uid, slug) VALUES (?, ?)')
  const checkSlug = db.prepare('SELECT 1 FROM work_item_slugs WHERE uid = ? AND slug = ?')
  const putSidecar = db.prepare(`
    INSERT INTO work_item_sidecar (uid, queue, rank, scheduled, calendar_json, due_local, time_spent_local)
    VALUES (:uid, :queue, :rank, :scheduled, :calendar_json, :due_local, :time_spent_local)
    ON CONFLICT (uid) DO UPDATE SET queue = excluded.queue, rank = excluded.rank, scheduled = excluded.scheduled,
      calendar_json = excluded.calendar_json, due_local = excluded.due_local, time_spent_local = excluded.time_spent_local`)

  const items = {
    temporaryId() {
      const row = db.prepare('UPDATE draft_ids SET lowest = lowest - 1 RETURNING lowest').get()!
      return Number(row.lowest)
    },
    /** Writes a Work Item, replacing the one with its uid. */
    put(item: StoredWorkItem) {
      putItem.run({
        uid: item.uid,
        repo: item.repo,
        backend: item.backend,
        remote_id: item.remoteId,
        rev: item.rev,
        type: item.type,
        title: item.title,
        state: item.state,
        done: item.done ? 1 : 0,
        parent_uid: item.parentUid ?? null,
        priority: item.priority ?? null,
        story_points: item.storyPoints ?? null,
        tags_json: JSON.stringify(item.tags),
        due: item.due ?? null,
        time_spent_minutes: item.timeSpentMinutes ?? null,
        created_at: item.createdAt,
        updated_at: item.updatedAt,
        description: item.description,
        acceptance_criteria: item.acceptanceCriteria,
        repro_steps: item.reproSteps,
        body_format_json: JSON.stringify(item.bodyFormat),
        filtered: item.filtered ? 1 : 0,
        deleted: item.deleted ? 1 : 0,
        area_path: item.areaPath ?? null,
        custom_fields_json: JSON.stringify(item.customFields ?? {}),
      })
      addSlug.run(item.uid, slugify(item.title))
    },
    /** The Work Item with this uid, deleted or not; undefined when there is none. */
    get(uid: string): StoredWorkItem | undefined {
      const row = getItem.get(uid) as Row | undefined
      return row ? rowToItem(row) : undefined
    },
    /**
     * By Repo and ID. Deleted and filtered rows are opt-in independently.
     * `prefix` keeps the uids starting with it, such as one ADO project's (`adoPrefix`).
     */
    list(filter: { repo?: string; prefix?: string; includeDeleted?: boolean; includeFiltered?: boolean } = {}): StoredWorkItem[] {
      return (listAll.all({ repo: filter.repo ?? null, prefix: filter.prefix ?? null, deleted: filter.includeDeleted ? 1 : 0, filtered: filter.includeFiltered ? 1 : 0 }) as Row[]).map(rowToItem)
    },
    /** Marks a Work Item deleted, keeping its row until the deletion is pushed or a pull drops it. */
    markDeleted(uid: string) {
      markDeleted.run(uid)
    },
    /** Removes a Work Item for good, with its sidecar. */
    remove(uid: string) {
      removeItem.run(uid)
    },
    /** A Work Item's Parent; undefined when it has none, or it isn't in the store (not pulled yet). */
    parentOf(uid: string): StoredWorkItem | undefined {
      const parentUid = items.get(uid)?.parentUid
      return parentUid === undefined ? undefined : items.get(parentUid)
    },
    /** A Work Item's children that aren't deleted, by ID. */
    children(uid: string): StoredWorkItem[] {
      return (childrenOf.all(uid) as Row[]).map(rowToItem)
    },
  }

  const sidecar = {
    has: (uid: string) => !!getSidecar.get(uid),
    /** A Work Item's sidecar fields; empty when it has none. */
    get(uid: string): Sidecar {
      const row = getSidecar.get(uid) as Row | undefined
      return row ? rowToSidecar(row) : {}
    },
    /**
     * Changes a Work Item's sidecar fields: each field `changes` names is set,
     * or cleared when it is undefined, and the rest are kept. The Work Item
     * must be in the store.
     */
    set(uid: string, changes: Sidecar) {
      const next: Sidecar = { ...sidecar.get(uid), ...changes }
      putSidecar.run({
        uid,
        queue: next.queue ?? null,
        rank: next.rank ?? null,
        scheduled: next.scheduled ?? null,
        calendar_json: next.calendar === undefined ? null : JSON.stringify(next.calendar),
        due_local: next.dueLocal ?? null,
        time_spent_local: next.timeSpentLocal ?? null,
      })
    },
  }

  const syncQueue = {
    /** Queues a change to push to Azure DevOps, and returns its id. Refuses a Local Work Item's, which is never pushed (ADR 0011). */
    enqueue(change: { uid: string; op: SyncOp; patch: unknown; baseRev?: number }): number {
      if (!change.uid.startsWith('ado:')) throw new Error(`${change.uid} is a Local Work Item, never pushed to Azure DevOps: its changes aren't queued.`)
      const result = enqueue.run({ uid: change.uid, op: change.op, patch_json: JSON.stringify(change.patch), base_rev: change.baseRev ?? null, at: now().toISOString() })
      return Number(result.lastInsertRowid)
    },
    /** The changes still to push, oldest first: all of them, or one Work Item's. */
    pending(filter: { uid?: string } = {}): QueuedChange[] {
      return (pendingChanges.all({ uid: filter.uid ?? null }) as Row[]).map(rowToChange)
    },
    clearError(id: number) {
      db.prepare('UPDATE sync_queue SET last_error = NULL, updated_at = ? WHERE id = ?').run(now().toISOString(), id)
    },
    replacePatch(id: number, patch: unknown) {
      db.prepare('UPDATE sync_queue SET patch_json = ?, updated_at = ? WHERE id = ?').run(JSON.stringify(patch), now().toISOString(), id)
    },
    rebase(uid: string, rev: number) {
      db.prepare('UPDATE sync_queue SET base_rev = ?, updated_at = ? WHERE uid = ?').run(rev, now().toISOString(), uid)
    },
    /** The user asked for a Work Item's push: its backoff starts over. Why a push last failed is kept. */
    resetAttempts(uid: string) {
      db.prepare('UPDATE sync_queue SET attempts = 0 WHERE uid = ?').run(uid)
    },
    /** A push of the change failed: counts it and keeps why. The change stays queued. */
    failed(id: number, error: string) {
      failChange.run({ id, error, at: now().toISOString() })
    },
    /** The change was pushed: drops it from the queue. */
    dequeue(id: number) {
      dequeue.run(id)
    },
  }

  const processCache = {
    /** The cached process of an ADO project, and when it was fetched; undefined when it hasn't been. */
    get(org: string, project: string): { process: AdoProcess; fetchedAt: string } | undefined {
      const row = getProcess.get(org, project) as Row | undefined
      return row ? { process: cachedProcess(row.process_json as string), fetchedAt: row.fetched_at as string } : undefined
    },
    /** Keeps a project's process as just fetched, replacing what was cached. */
    set(org: string, project: string, process: AdoProcess) {
      putProcess.run({ org, project, process_json: JSON.stringify(process), at: now().toISOString() })
    },
  }

  function replaceParentUid(old: string, uid: string | null) {
    db.prepare('UPDATE work_items SET parent_uid = ? WHERE parent_uid = ?').run(uid, old)
    for (const path of ['$.before.parentUid', '$.values.parentUid']) {
      db.prepare('UPDATE sync_queue SET patch_json = json_set(patch_json, ?, ?) WHERE json_extract(patch_json, ?) = ?').run(path, uid, path, old)
    }
  }

  return {
    isOpen: () => db.isOpen,
    replaceParentUid,
    resolveDraft(uid: string) {
      return String(db.prepare('SELECT uid FROM draft_aliases WHERE draft = ?').get(uid)?.uid ?? uid)
    },
    importDecided: (repo: string) => !!db.prepare('SELECT 1 FROM import_decisions WHERE repo = ?').get(repo),
    finishImport(repo: string) {
      db.prepare('INSERT OR IGNORE INTO import_decisions VALUES (?)').run(repo)
    },
    recordSlug(uid: string, slug: string) {
      addSlug.run(uid, slug.toLowerCase())
    },
    hasSlug(uid: string, slug: string): boolean {
      return !!checkSlug.get(uid, slug.toLowerCase())
    },
    /** Inside the create acknowledgement transaction. Rename references only,
     * never arbitrary text (a description could contain the temporary uid). */
    rekey(old: string, created: StoredWorkItem) {
      const uid = created.uid
      items.put(created)
      db.prepare('INSERT OR IGNORE INTO work_item_slugs (uid, slug) SELECT ?, slug FROM work_item_slugs WHERE uid = ?').run(uid, old)
      db.prepare('INSERT OR REPLACE INTO draft_aliases VALUES (?, ?)').run(old, uid)
      // A recovery pull may already have inserted the accepted item's default
      // sidecar. The user's draft sidecar takes precedence.
      if (sidecar.has(old)) db.prepare('DELETE FROM work_item_sidecar WHERE uid = ?').run(uid)
      db.prepare('UPDATE work_item_sidecar SET uid = ? WHERE uid = ?').run(uid, old)
      db.prepare('UPDATE sync_queue SET uid = ? WHERE uid = ?').run(uid, old)
      replaceParentUid(old, uid)
      items.remove(old)
    },
    /** Commit the optimistic row and its pending changes together. */
    transaction<T>(write: () => T): T {
      db.exec('BEGIN IMMEDIATE')
      try {
        const result = write()
        db.exec('COMMIT')
        return result
      } catch (error) {
        db.exec('ROLLBACK')
        throw error
      }
    },
    items,
    sidecar,
    syncQueue,
    processCache,
    /** Closes the database; closing it again does nothing. */
    close: () => {
      if (db.isOpen) db.close()
    },
  }
}

export type WorkItemDb = ReturnType<typeof openWorkItemDb>
