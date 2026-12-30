// The Repos of a Workspace and its `.project-manager.json` (docs/specs/home-repo.md,
// "How Repos are found"). Plain Node (no Electron), so the app plugin's tools
// and check hook can find Repos the same way the app does.

import type { Dirent } from 'node:fs'
import { readFile, realpath } from 'node:fs/promises'
import { homedir } from 'node:os'
import { basename, dirname, isAbsolute, join, relative, resolve, sep } from 'node:path'
import { WORKSPACE_SETTINGS_FILE, type Repo, type RepoCandidate, type RepoWorktree } from '../shared/api'
import { boardNames, boardSettingsOf, type BoardSettingsByRepo, type BoardSettingsChange } from '../shared/boardSettings'
import { isRepoFolderName, repoName } from '../shared/repoName'
import { workspaceStatesOf, type WorkspaceState, type WorkspaceStates } from '../shared/workItems'
import {
  adoDefaultsOf,
  adoDefaultsProblem,
  adoOrgUrl,
  repoConfigOf,
  repoWorkItemsConfig,
  repoWorkItemsProblem,
  withAdoDefaultsChanged,
  workItemsSettingsOf,
  type AdoDefaults,
  type RepoWorkItemsConfig,
  type WorkItemsSettings,
} from '../shared/workItemsBackend'
import { DEFAULT_READ_TIMEOUT_MS, nodeFs, setMounts, withTimeout, type WorkspaceFs } from './fileSystem'
import { branchOfHead, gitDirOfFile } from './gitBranch'
import { originUrl, type PointerRepo } from './repoPointers'

export { WORKSPACE_SETTINGS_FILE }

/** One checked Repo in `.project-manager.json`'s `repos`: a bare name, or `{ "name", "about" }`. */
export interface RepoChoice {
  name: string
  /** A one-line description for the AGENTS.md pointer line; `''` when none. */
  about: string
}

/** One folder added through Settings (Work Item 139): a choice to check, wherever it sits on disk. */
export interface RepoFolder {
  /** The Repo's name, which is also its mount point at the Workspace root: its files are `<name>/<path>`. */
  name: string
  /** The folder as the file gives it: absolute, `~` for the home folder, or Workspace-relative. */
  path: string
  /** The folder's absolute path. */
  folder: string
}

export interface WorkspaceSettings {
  /**
   * Workspace-relative folders that are never Repos and that the tree, search,
   * link targets and Repo detection never walk into.
   */
  exclude: string[]
  /** The folders added through Settings, inside the Workspace or anywhere on disk; the choices beyond the found ones. */
  folders: RepoFolder[]
  /**
   * The checked Repos (Work Item 135), or null when the file has no `repos`
   * list. Repos are never inferred: only a listed candidate is one, and once
   * the list is set, a candidate it doesn't list is never walked.
   */
  repos: RepoChoice[] | null
  /** The States a Work Item can be in (Work Item 226): `states`, or the default when it has none or breaks the rules. */
  states: WorkspaceStates
}

export const NO_WORKSPACE_SETTINGS: WorkspaceSettings = { exclude: [], folders: [], repos: null, states: workspaceStatesOf(undefined) }

/** An absolute path with the home folder written as `~`, so the file reads the same on every machine. */
export function tildePath(absolute: string): string {
  const home = homedir()
  const inside = relative(home, absolute)
  return inside === '' ? '~' : !inside.startsWith('..') && !isAbsolute(inside) ? `~/${inside.split(sep).join('/')}` : absolute
}

/** A `folders` path as given (absolute, `~/…`, or Workspace-relative) as an absolute path. */
export function expandPath(given: string, root: string): string {
  if (given === '~' || given.startsWith('~/')) return join(homedir(), ...given.slice(2).split('/').filter(Boolean))
  return isAbsolute(given) ? resolve(given) : resolve(root, ...given.split('/').filter(Boolean))
}

/** A `folders` entry, `{ "name", "path" }`, as a folder; null when it names none. */
function repoFolder(entry: unknown, root: string): RepoFolder | null {
  if (!entry || typeof entry !== 'object' || Array.isArray(entry)) return null
  const { name, path } = entry as { name?: unknown; path?: unknown }
  const clean = repoName(name)
  if (!clean || typeof path !== 'string' || !path.trim()) return null
  const given = path.trim()
  return { name: clean, path: given, folder: expandPath(given, root) }
}

export interface RepoOptions {
  fs?: Partial<WorkspaceFs>
  readTimeoutMs?: number
}

/** An exclude entry as a clean Workspace-relative folder path, or null when it names none. */
function excludedFolder(entry: unknown): string | null {
  if (typeof entry !== 'string') return null
  const path = entry.trim().replaceAll('\\', '/').replace(/^(\.\/)+/, '').replace(/\/+$/, '')
  if (!path || path.startsWith('/') || /^[a-zA-Z]:/.test(path)) return null
  return path.split('/').some((part) => part === '' || part === '.' || part === '..') ? null : path
}

/** A `repos` entry, a bare name or `{ "name", "about" }`, as a choice; null when it names no Repo. */
function repoChoice(entry: unknown): RepoChoice | null {
  if (typeof entry === 'string') {
    const name = repoName(entry)
    return name ? { name, about: '' } : null
  }
  if (!entry || typeof entry !== 'object' || Array.isArray(entry)) return null
  const { name, about } = entry as { name?: unknown; about?: unknown }
  const clean = repoName(name)
  return clean ? { name: clean, about: typeof about === 'string' ? about.trim() : '' } : null
}

/** The settings in a parsed `.project-manager.json`: each key on its own, so one bad key doesn't lose the others. */
function settingsOf(parsed: unknown, root: string): WorkspaceSettings {
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return NO_WORKSPACE_SETTINGS
  const { exclude, folders, repos, states } = parsed as { exclude?: unknown; folders?: unknown; repos?: unknown; states?: unknown }
  const choices = Array.isArray(repos) ? repos.flatMap((entry) => repoChoice(entry) ?? []) : null
  const added = Array.isArray(folders) ? folders.flatMap((entry) => repoFolder(entry, root) ?? []) : []
  return {
    exclude: Array.isArray(exclude) ? [...new Set(exclude.flatMap((entry) => excludedFolder(entry) ?? []))] : [],
    folders: added.filter((folder, i) => added.findIndex((f) => f.name === folder.name) === i),
    repos: choices && choices.filter((choice, i) => choices.findIndex((c) => c.name === choice.name) === i),
    states: workspaceStatesOf(states),
  }
}

/** Mounts each added folder whose name isn't already its folder at the root, so `<name>/<path>` reaches it (`fileSystem.ts`). */
function mountFolders(root: string, settings: WorkspaceSettings): WorkspaceSettings {
  const mounted = settings.folders.filter((f) => resolve(f.folder) !== join(root, f.name))
  setMounts(root, new Map(mounted.map((f) => [f.name, f.folder])))
  return settings
}

/**
 * Reads `.project-manager.json`, `{ "repos": ["galton"], "exclude":
 * ["galton_data_lake"], "states": [{ "name": "Open", "done": false }, …] }`. A missing or bad file (not JSON, not an object)
 * means no Repos and no exclusions, so the Workspace still opens; a key that
 * isn't a list is ignored and bad entries are dropped.
 */
export async function readWorkspaceSettings(root: string, options: RepoOptions = {}, onWorkItems?: (settings: WorkItemsSettings) => void): Promise<WorkspaceSettings> {
  const parsed = await settingsJson(root, options)
  onWorkItems?.(workItemsSettingsOf(parsed))
  return mountFolders(root, settingsOf(parsed, root))
}

/** `.project-manager.json` parsed, or undefined when it is missing, can't be read or isn't JSON. */
async function settingsJson(root: string, options: RepoOptions): Promise<unknown> {
  const readFile = options.fs?.readFile ?? nodeFs.readFile
  const timeoutMs = options.readTimeoutMs ?? DEFAULT_READ_TIMEOUT_MS
  try {
    const text = await withTimeout(readFile(join(root, WORKSPACE_SETTINGS_FILE), 'utf8'), timeoutMs, WORKSPACE_SETTINGS_FILE)
    return JSON.parse(text.toString()) as unknown
  } catch {
    return undefined
  }
}

/**
 * Where each Repo's Work Items live (ADO #569): the `ado` defaults and each
 * `repos` entry's `workItems` block. `resolveRepoWorkItems` applies the one to the other.
 */
export async function readWorkItemsSettings(root: string, options: RepoOptions = {}): Promise<WorkItemsSettings> {
  return workItemsSettingsOf(await settingsJson(root, options))
}

/** Each Repo's Board settings, its `workItems.board` (docs/specs/board-settings-custom-fields.md, section 1). */
export async function readBoardSettings(root: string, options: RepoOptions = {}): Promise<BoardSettingsByRepo> {
  return boardSettingsOf(await settingsJson(root, options))
}

/** Whether a Workspace-relative path is an excluded folder or inside one. */
export function isExcluded(settings: WorkspaceSettings, path: string): boolean {
  return settings.exclude.some((folder) => path === folder || path.startsWith(`${folder}/`))
}

export interface FindReposOptions extends RepoOptions {
  settings?: WorkspaceSettings
  /** The root's entries, when the caller has read them already (the tree walk), so the root is read once. */
  entries?: Dirent[]
}

/**
 * The Repo a Workspace-relative path belongs to: the Repo it sits in, or the
 * Repo whose worktree it sits in (a worktree's `work-items/` is a branch copy,
 * so its Work Items are its Repo's); `''`, the home repo, otherwise.
 */
export function repoOfPath(repos: readonly Repo[], path: string): string {
  const inside = (folder: string) => path === folder || path.startsWith(`${folder}/`)
  const repo = repos.find((r) => inside(r.path)) ?? repos.find((r) => r.worktrees.some((w) => inside(w.path)))
  return repo?.path ?? ''
}

/**
 * The Repo a Chat's folder (Workspace-relative, `''` at the root) is in, for a
 * Work Item tool call that names none: as `repoOfPath`, but a folder in no
 * checked Repo is refused rather than taken for the home repo's. A Chat set to a
 * Repo keeps its folder when that Repo is unchecked, and its calls must not
 * land on the home repo's Work Items then.
 */
export function chatRepoOf(repos: readonly Repo[], folder: string): string {
  const repo = repoOfPath(repos, folder)
  if (folder !== '' && repo === '') {
    throw new Error(
      `This Chat runs in ${folder}, and ${folder} isn’t a checked Repo any more, so the call must name its Repo: repo "" for the Workspace’s own, or a checked Repo’s name.`,
    )
  }
  return repo
}

const byName = (a: Repo, b: Repo) => a.name.localeCompare(b.name, undefined, { numeric: true, sensitivity: 'base' })

/** A worktree's git dir: `<repo git dir>/worktrees/<name>`. */
const WORKTREE_GIT_DIR = /^(.*)[\\/]worktrees[\\/][^\\/]+[\\/]?$/

/**
 * Where an absolute `path` inside a linked git worktree is in that worktree's
 * main checkout, wherever the worktree sits; null when `path` isn't in a
 * linked worktree (or its main checkout's `.git` isn't a folder named `.git`).
 * Reads each `.git` from `path` up, never runs git.
 */
export async function inMainCheckout(path: string): Promise<string | null> {
  for (let dir = path; ; dir = dirname(dir)) {
    const text = await readFile(join(dir, '.git'), 'utf8').catch((error: NodeJS.ErrnoException) => (error.code === 'EISDIR' ? '' : null))
    if (text === '') return null
    if (text !== null) {
      const gitDir = /^gitdir:\s*(.+?)\s*$/m.exec(text)?.[1]
      const common = gitDir ? WORKTREE_GIT_DIR.exec(resolve(dir, gitDir))?.[1] : undefined
      if (!common || basename(common) !== '.git') return null
      return join(dirname(common), relative(dir, path))
    }
    if (dirname(dir) === dir) return null
  }
}

/** A candidate's folder and git data, as `detectCandidates` found it. */
interface Detected {
  name: string
  gitDir: string
  head: string
  /** Set for a folder added through Settings (Work Item 139). */
  added?: RepoFolder
}

/**
 * The candidates of a Workspace: each folder one level below the root whose
 * `.git` is a folder, or a file that doesn't point into another candidate's
 * `.git/worktrees/` (that marks a worktree of it). Reads only each folder's
 * `.git`, never the rest of it. Excluded folders are never candidates and never read.
 */
async function detectCandidates(root: string, options: FindReposOptions, settings: WorkspaceSettings) {
  const fs = { ...nodeFs, ...options.fs }
  const timeoutMs = options.readTimeoutMs ?? DEFAULT_READ_TIMEOUT_MS
  const read = (path: string) =>
    withTimeout(fs.readFile(path, 'utf8'), timeoutMs, path).then((text) => text.toString(), () => null)
  // Git records real paths, and the Workspace may have been opened through a symlink.
  const real = (p: string) => realpath(p).catch(() => p)
  const roots = [...new Set([await real(root), resolve(root)])]
  /** Each added folder's bases (given and real), mapping to `<name>/…`. */
  const mounted = await Promise.all(
    settings.folders.map(async (f) => ({ name: f.name, bases: [...new Set([await real(f.folder), resolve(f.folder)])] })),
  )
  const workspacePath = (absolute: string): string | null => {
    for (const base of roots) {
      const inside = relative(base, absolute)
      if (inside && !inside.startsWith('..') && !isAbsolute(inside)) return inside.split(sep).join('/')
    }
    for (const { name, bases } of mounted) {
      for (const base of bases) {
        const inside = relative(base, absolute)
        if (!inside.startsWith('..') && !isAbsolute(inside)) return inside ? `${name}/${inside.split(sep).join('/')}` : name
      }
    }
    return null
  }

  let entries = options.entries
  try {
    entries ??= await withTimeout(fs.readdir(root, { withFileTypes: true }), timeoutMs, root)
  } catch {
    return { found: [] as Detected[], taken: [] as RepoFolder[], read, readdir: fs.readdir, timeoutMs, workspacePath }
  }
  const folders = entries.filter((e) => e.isDirectory() && isRepoFolderName(e.name) && !isExcluded(settings, e.name))
  // An added folder whose name is a folder at the root isn't offered: the name is taken (Work Item 139).
  const rootNames = new Set(entries.filter((e) => e.isDirectory()).map((e) => e.name))
  const taken = settings.folders.filter((f) => rootNames.has(f.name))
  const added = settings.folders.filter((f) => !rootNames.has(f.name))

  /** A folder's git dir and HEAD, or null when it isn't a repo. */
  async function probe(name: string, dir: string, addedFolder?: RepoFolder) {
    const ownHead = await read(join(dir, '.git', 'HEAD'))
    if (ownHead !== null) return { name, gitDir: join(dir, '.git'), head: ownHead, gitFile: false, added: addedFolder }
    const gitFile = await read(join(dir, '.git'))
    const gitDir = gitFile === null ? null : gitDirOfFile(gitFile, dir)
    if (!gitDir) return null
    return { name, gitDir, head: (await read(join(gitDir, 'HEAD'))) ?? '', gitFile: true, added: addedFolder }
  }
  const probed = (
    await Promise.all([...folders.map((e) => probe(e.name, join(root, e.name))), ...added.map((f) => probe(f.name, f.folder, f))])
  ).filter((c) => c !== null)
  const folderRepos = new Set(probed.filter((c) => !c.gitFile).map((c) => c.name))

  /** A `.git` file pointing into `<candidate>/.git/worktrees/` marks a worktree of it. */
  function isWorktreeOfRepo(gitDir: string): boolean {
    const common = WORKTREE_GIT_DIR.exec(gitDir)?.[1]
    const path = common ? workspacePath(common) : null
    return path !== null && path.endsWith('/.git') && folderRepos.has(path.slice(0, -'/.git'.length))
  }

  const found: Detected[] = probed
    .filter((c) => !c.gitFile || !isWorktreeOfRepo(c.gitDir))
    .map(({ name, gitDir, head, added: addedFolder }) => (addedFolder ? { name, gitDir, head, added: addedFolder } : { name, gitDir, head }))
  return { found, taken, read, readdir: fs.readdir, timeoutMs, workspacePath }
}

/** Whether `name` is checked: listed in `repos`. */
const isListed = (settings: WorkspaceSettings, name: string) => settings.repos?.some((choice) => choice.name === name) ?? false

/**
 * The names of every candidate (Work Item 135): checked or not. A tree walk
 * leaves out the unchecked ones once `repos` is set (`unlistedCandidates`).
 */
export async function findCandidateNames(root: string, options: FindReposOptions = {}): Promise<string[]> {
  const settings = options.settings ?? (await readWorkspaceSettings(root, options))
  return (await detectCandidates(root, options, settings)).found.map((c) => c.name)
}

/** The candidates a walk never reads: once `repos` is set, every one it doesn't list. */
export function unlistedCandidates(settings: WorkspaceSettings, candidates: readonly string[]): Set<string> {
  return new Set(settings.repos === null ? [] : candidates.filter((name) => !isListed(settings, name)))
}

/** The names already in use for a Repo: the folders at the root and the added folders. */
export async function takenRepoNames(root: string, options: FindReposOptions = {}): Promise<Set<string>> {
  const fs = { ...nodeFs, ...options.fs }
  const settings = options.settings ?? (await readWorkspaceSettings(root, options))
  const entries = await fs.readdir(root, { withFileTypes: true }).catch(() => [])
  return new Set([...entries.filter((e) => e.isDirectory()).map((e) => e.name), ...settings.folders.map((f) => f.name)])
}

/**
 * The candidates for Settings to offer, by name: each with whether it is
 * checked and its description, then any Repo `repos` lists that is no longer
 * a candidate (its folder gone or no longer a repo), so it can be unchecked.
 */
export async function findRepoCandidates(root: string, options: FindReposOptions = {}): Promise<RepoCandidate[]> {
  const settings = options.settings ?? (await readWorkspaceSettings(root, options))
  const { found, taken } = await detectCandidates(root, options, settings)
  const names = found.map((c) => c.name)
  const aboutOf = (name: string) => settings.repos?.find((choice) => choice.name === name)?.about ?? ''
  const present = found.map(
    (c): RepoCandidate => ({ name: c.name, checked: isListed(settings, c.name), about: aboutOf(c.name), ...(c.added ? { added: true, path: c.added.path } : {}) }),
  )
  // An added folder that isn't a repo (gone, or never was) stays listed so it can be removed; a taken name says so.
  const addedGone = settings.folders
    .filter((f) => taken.includes(f) || !names.includes(f.name))
    .map((f): RepoCandidate => ({
      name: f.name,
      checked: isListed(settings, f.name),
      about: aboutOf(f.name),
      added: true,
      path: f.path,
      missing: true,
      problem: taken.includes(f) ? 'name taken' : 'not found',
    }))
  const gone = (settings.repos ?? [])
    .filter((choice) => !names.includes(choice.name) && !settings.folders.some((f) => f.name === choice.name))
    .map((choice): RepoCandidate => ({ name: choice.name, checked: true, about: choice.about, missing: true, problem: 'not found' }))
  return [...present, ...addedGone, ...gone].sort((a, b) => a.name.localeCompare(b.name, undefined, { numeric: true, sensitivity: 'base' }))
}

/**
 * The Repos of a Workspace: the candidates `.project-manager.json` lists in
 * `repos` (Work Item 135). Repos are never inferred, so with no list there
 * are none. Each Repo lists its worktrees inside the Workspace, wherever they
 * sit, from its `.git/worktrees/*\/gitdir`. Excluded folders are never Repos and never read.
 */
export async function findRepos(root: string, options: FindReposOptions = {}): Promise<Repo[]> {
  const settings = options.settings ?? (await readWorkspaceSettings(root, options))
  if (!settings.repos?.length) return []
  const { found, read, readdir, timeoutMs, workspacePath } = await detectCandidates(root, options, settings)

  async function worktreesOf(gitDir: string): Promise<RepoWorktree[]> {
    const admin = join(gitDir, 'worktrees')
    const names = await withTimeout(readdir(admin, { withFileTypes: true }), timeoutMs, admin).catch(() => [])
    const worktrees = await Promise.all(
      names
        .filter((e) => e.isDirectory())
        .map(async (e): Promise<RepoWorktree | null> => {
          const adminDir = join(admin, e.name)
          const recorded = (await read(join(adminDir, 'gitdir')))?.trim()
          if (!recorded) return null
          const dotGit = isAbsolute(recorded) ? recorded : resolve(adminDir, recorded)
          const path = workspacePath(dirname(dotGit))
          // A worktree whose folder is gone (not yet pruned) has no `.git` file left.
          if (path === null || (await read(dotGit)) === null) return null
          return { path, branch: branchOfHead((await read(join(adminDir, 'HEAD'))) ?? '') }
        }),
    )
    return worktrees.filter((w) => w !== null).sort((a, b) => (a.path < b.path ? -1 : a.path > b.path ? 1 : 0))
  }

  const repos = await Promise.all(
    found
      .filter((c) => isListed(settings, c.name))
      .map(async (c): Promise<Repo> => ({
        name: c.name,
        path: c.name,
        branch: branchOfHead(c.head),
        worktrees: await worktreesOf(c.gitDir),
      })),
  )
  return repos.sort(byName)
}

/**
 * What the generated blocks say about each checked Repo (Work Item 138), by
 * name: its description, its path as the pointer line gives it (the folder
 * name inside the Workspace, or an added folder's path as written), its
 * `origin` remote read from its git config, and its `.gitignore` line when it
 * sits inside the Workspace. Null when `.project-manager.json` has no `repos`
 * list, so nothing is written. A checked Repo whose folder is gone is left out.
 */
export async function checkedRepoPointers(root: string, options: FindReposOptions = {}): Promise<PointerRepo[] | null> {
  const settings = options.settings ?? (await readWorkspaceSettings(root, options))
  if (settings.repos === null) return null
  const { found, read } = await detectCandidates(root, options, settings)
  const repos = await Promise.all(
    found
      .filter((c) => isListed(settings, c.name))
      .map(async (c): Promise<PointerRepo> => {
        const folder = c.added?.folder ?? join(root, c.name)
        const inside = relative(root, folder)
        const ignore = inside && !inside.startsWith('..') && !isAbsolute(inside) ? `/${inside.split(sep).join('/')}/` : null
        const config = await read(join(c.gitDir, 'config'))
        return {
          name: c.name,
          about: settings.repos?.find((choice) => choice.name === c.name)?.about ?? '',
          path: c.added?.path ?? c.name,
          remote: config === null ? null : originUrl(config),
          ignore,
        }
      }),
  )
  return repos.sort((a, b) => a.name.localeCompare(b.name, undefined, { numeric: true, sensitivity: 'base' }))
}

/** Why `.project-manager.json` can't be changed from Settings: it isn't a JSON object, which only a hand edit can fix. */
export class WorkspaceSettingsFileError extends Error {
  constructor() {
    super(`${WORKSPACE_SETTINGS_FILE} isn't a JSON object, so Settings left it as it is. Fix it by hand, then try again.`)
  }
}

/** The file's text as an object to change, `{}` for no file. */
function editable(text: string | null): Record<string, unknown> {
  if (text === null) return {}
  let parsed: unknown
  try {
    parsed = JSON.parse(text)
  } catch {
    throw new WorkspaceSettingsFileError()
  }
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) throw new WorkspaceSettingsFileError()
  return parsed as Record<string, unknown>
}

const entryName = (entry: unknown) => repoChoice(entry)?.name ?? null
const folderEntryName = (entry: unknown) =>
  entry && typeof entry === 'object' && !Array.isArray(entry) ? repoName((entry as { name?: unknown }).name) : null

/**
 * `.project-manager.json`'s text with a folder added to `folders` as
 * `{ name, path }`, unchecked: a choice, not yet a Repo (Work Item 139). An
 * entry of that name already there is replaced. Throws when the text isn't a JSON object.
 */
export function withFolderAdded(text: string | null, name: string, path: string): string {
  const settings = editable(text)
  const entries: unknown[] = Array.isArray(settings.folders) ? settings.folders : []
  return written({ ...settings, folders: [...entries.filter((entry) => folderEntryName(entry) !== name), { name, path }] })
}

/** `.project-manager.json`'s text with an added folder taken out of `folders`, and out of `repos` if checked. */
export function withFolderRemoved(text: string | null, name: string): string {
  const settings = editable(text)
  const folders: unknown[] = Array.isArray(settings.folders) ? settings.folders : []
  const repos: unknown[] = Array.isArray(settings.repos) ? settings.repos : []
  const kept: Record<string, unknown> = { ...settings, folders: folders.filter((entry) => folderEntryName(entry) !== name) }
  if (Array.isArray(settings.repos)) kept.repos = repos.filter((entry) => entryName(entry) !== name)
  return written(kept)
}

/** The name a picked folder would get: its basename. */
export const suggestedRepoName = (folder: string) => basename(folder)

/** The file's text written back: two-space JSON, as people write it, ending in a newline. */
const written = (settings: Record<string, unknown>) => `${JSON.stringify(settings, null, 2)}\n`

/**
 * `.project-manager.json`'s text (null when there is no file) with `name`
 * checked or unchecked in `repos`. Every other key, and every other entry as
 * it was written, is kept; a newly checked Repo is added as a bare name.
 * Throws `WorkspaceSettingsFileError` when the text isn't a JSON object.
 */
export function withRepoChecked(text: string | null, name: string, checked: boolean): string {
  const settings = editable(text)
  const entries: unknown[] = Array.isArray(settings.repos) ? settings.repos : []
  const listed = entries.some((entry) => entryName(entry) === name)
  if (checked) return written({ ...settings, repos: listed ? entries : [...entries, name] })
  return written({ ...settings, repos: entries.filter((entry) => entryName(entry) !== name) })
}

/**
 * `.project-manager.json`'s text with a checked Repo's one-line description
 * set: `{ "name", "about" }`, or back to a bare name when `about` is blank.
 * Other keys and entries are kept. Throws when the text isn't a JSON object.
 */
export function withRepoAbout(text: string | null, name: string, about: string): string {
  const settings = editable(text)
  const entries: unknown[] = Array.isArray(settings.repos) ? settings.repos : []
  const line = about.replace(/\s+/g, ' ').trim()
  const own = (entry: unknown) => {
    const kept = entry && typeof entry === 'object' && !Array.isArray(entry) ? { ...(entry as Record<string, unknown>) } : {}
    if (!line) {
      delete kept.about
      const rest = Object.keys(kept).filter((key) => key !== 'name')
      return rest.length === 0 ? name : { ...kept, name }
    }
    return { ...kept, name, about: line }
  }
  return written({ ...settings, repos: entries.map((entry) => (entryName(entry) === name ? own(entry) : entry)) })
}

/**
 * `.project-manager.json`'s text with `states` set to the Workspace's States,
 * in order (Work Item 228), as `{ "name", "done" }`. Other keys are kept.
 * Throws when the text isn't a JSON object.
 */
export function withStates(text: string | null, states: readonly WorkspaceState[]): string {
  return written({ ...editable(text), states: states.map(({ name, done }) => ({ name, done })) })
}

const objectEntry = (value: unknown): Record<string, unknown> =>
  value && typeof value === 'object' && !Array.isArray(value) ? { ...(value as Record<string, unknown>) } : {}

/** `kept` with each of `keys` as `values` has it, or gone when it has none; other keys are untouched. */
function withKeys(kept: Record<string, unknown>, keys: readonly string[], values: object): Record<string, unknown> {
  for (const key of keys) {
    const value = (values as Record<string, unknown>)[key]
    if (value === undefined) delete kept[key]
    else kept[key] = value
  }
  return kept
}

/** An organization URL as it is written: with no trailing slash. */
const writtenOrg = <T extends { org?: string }>(values: T): T => (values.org ? { ...values, org: adoOrgUrl(values.org) ?? values.org } : values)

/**
 * `.project-manager.json`'s text with the Workspace's default organization and
 * project set under `ado` (ADO #569); one not given is removed, and so is an
 * `ado` left empty. A Repo the new default moves to another organization or
 * project loses its `areaPath` (`withAdoDefaultsChanged`). Other keys are kept.
 * Throws when the text isn't a JSON object, or the organization isn't an Azure
 * DevOps one.
 */
export function withAdoDefaults(text: string | null, defaults: AdoDefaults): string {
  const settings = editable(text)
  const problem = adoDefaultsProblem(defaults)
  if (problem) throw new Error(problem)
  const next = writtenOrg(adoDefaultsOf(defaults))
  const ado = withKeys(objectEntry(settings.ado), ['org', 'project'], next)
  if (Object.keys(ado).length > 0) settings.ado = ado
  else delete settings.ado

  const before = workItemsSettingsOf(JSON.parse(text ?? '{}'))
  const after = withAdoDefaultsChanged(before, next)
  const areaPathOf = (all: WorkItemsSettings, name: string) => {
    const config = repoWorkItemsConfig(all, name)
    return config.backend === 'ado' ? config.areaPath : undefined
  }
  if (areaPathOf(before, '') && !areaPathOf(after, '')) {
    const home = objectEntry(settings.workItems)
    delete home.areaPath
    settings.workItems = home
  }
  if (Array.isArray(settings.repos)) {
    settings.repos = settings.repos.map((entry: unknown) => {
      const name = entryName(entry)
      if (name === null || !areaPathOf(before, name) || areaPathOf(after, name)) return entry
      const workItems = objectEntry(objectEntry(entry).workItems)
      delete workItems.areaPath
      return { ...objectEntry(entry), workItems }
    })
  }
  return written(settings)
}

const WORK_ITEMS_KEYS = ['backend', 'areaPath', 'org', 'project', 'assignedToMe', 'closedHistoryDays']

/**
 * `.project-manager.json`'s text with a checked Repo's `workItems` block set
 * in its `repos` entry (ADO #569). Keys the app doesn't know, and every other
 * entry, are kept. Throws when the text isn't a JSON object, the Repo isn't
 * listed or the block breaks the rules.
 */
export function withRepoWorkItems(text: string | null, name: string, config: RepoWorkItemsConfig): string {
  const settings = editable(text)
  const problem = repoWorkItemsProblem(config)
  if (problem) throw new Error(problem)
  const entries: unknown[] = Array.isArray(settings.repos) ? settings.repos : []
  if (name && !entries.some((entry) => entryName(entry) === name)) throw new Error(`${name} isn't one of the Workspace's Repos.`)
  const block = repoConfigOf(config)!
  const clean = block.backend === 'ado' ? writtenOrg(block) : block
  if (!name) return written({ ...settings, workItems: withKeys(objectEntry(settings.workItems), WORK_ITEMS_KEYS, clean) })
  return written({
    ...settings,
    repos: entries.map((entry) =>
      entryName(entry) === name
        ? { ...objectEntry(entry), name, workItems: withKeys(objectEntry(objectEntry(entry).workItems), WORK_ITEMS_KEYS, clean) }
        : entry,
    ),
  })
}

/** `block` with its `board` changed as `change` says, and with `board` gone when nothing is left in it. */
function withBoardChanged(block: Record<string, unknown>, change: BoardSettingsChange): Record<string, unknown> {
  const board = objectEntry(block.board)
  if (change.columns === null) delete board.columns
  else if (change.columns !== undefined) board.columns = boardNames(change.columns)
  if (change.fields !== undefined) {
    const fields = boardNames(change.fields)
    if (fields.length > 0) board.fields = fields
    else delete board.fields
  }
  if (Object.keys(board).length > 0) block.board = board
  else delete block.board
  return block
}

/**
 * `.project-manager.json`'s text with a Repo's Board settings changed in its
 * `workItems.board` (the home repo's, `''`, in the top-level block): each key
 * `change` gives is written, `columns: null` removing the key for every Column
 * and `"columns": []` choosing none. Every other key and entry is kept; a block
 * left empty is taken out, and an entry left with only its name goes back to a
 * bare name. Throws when the text isn't a JSON object or the Repo isn't listed.
 */
export function withRepoBoard(text: string | null, name: string, change: BoardSettingsChange): string {
  const settings = editable(text)
  if (!name) {
    const block = withBoardChanged(objectEntry(settings.workItems), change)
    if (Object.keys(block).length > 0) settings.workItems = block
    else delete settings.workItems
    return written(settings)
  }
  const entries: unknown[] = Array.isArray(settings.repos) ? settings.repos : []
  if (!entries.some((entry) => entryName(entry) === name)) throw new Error(`${name} isn't one of the Workspace's Repos.`)
  const changed = (entry: unknown) => {
    const kept: Record<string, unknown> = { ...objectEntry(entry), name }
    const block = withBoardChanged(objectEntry(kept.workItems), change)
    if (Object.keys(block).length > 0) kept.workItems = block
    else delete kept.workItems
    return Object.keys(kept).length === 1 ? name : kept
  }
  return written({ ...settings, repos: entries.map((entry) => (entryName(entry) === name ? changed(entry) : entry)) })
}

/** The folders the checked list puts in or out of a claude's reach (Work Item 137), all absolute. */
export interface RepoReach {
  /** Unchecked candidates inside the Workspace folder, which a claude there could reach unless denied. */
  unchecked: string[]
  /** Checked Repos outside the Workspace folder, which a claude reaches only once they're added. */
  outside: string[]
}

/** What `.project-manager.json`'s checked list means for a claude's reach; nothing either way with no `repos` list. */
export async function repoReach(root: string, options: FindReposOptions = {}): Promise<RepoReach> {
  const settings = options.settings ?? (await readWorkspaceSettings(root, options))
  if (settings.repos === null) return { unchecked: [], outside: [] }
  const { found } = await detectCandidates(root, options, settings)
  const isInside = (folder: string) => {
    const inside = relative(root, folder)
    return inside !== '' && !inside.startsWith('..') && !isAbsolute(inside)
  }
  const folders = found.map((c) => ({ folder: c.added?.folder ?? join(root, c.name), checked: isListed(settings, c.name) }))
  return {
    unchecked: folders.filter((f) => !f.checked && isInside(f.folder)).map((f) => f.folder),
    outside: folders.filter((f) => f.checked && !isInside(f.folder)).map((f) => f.folder),
  }
}
