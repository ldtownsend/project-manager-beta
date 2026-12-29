import type { Dirent } from 'node:fs'
import { join } from 'node:path'
import ignore, { type Ignore } from 'ignore'
import type { TreeFileKind, TreeFolder, TreeNode } from '../shared/api'
import { NOTES_FOLDER, spreadsheetFormat } from '../shared/tree'
import { workItemRepoOf } from '../shared/workItems'
import { DEFAULT_READ_TIMEOUT_MS, locate, nodeFs, withTimeout, type WorkspaceFs } from './fileSystem'
import { findCandidateNames, findRepos, isExcluded, type FindReposOptions, readWorkspaceSettings, unlistedCandidates, type WorkspaceSettings } from './repos'

/** Whether a top-level folder name is a detected Repo (`repos.ts`); classify never reads the disk itself. */
export type IsRepo = (name: string) => boolean

export const NO_REPOS: IsRepo = () => false

/**
 * Classifies a file by where it sits and its extension; null for files the app
 * doesn't show. A Markdown file directly in `work-items/` is a Work Item, and
 * so is one in `<repo>/work-items/` when `isRepo(repo)` (Work Item 65).
 */
export function classify(relativePath: string, isRepo: IsRepo = NO_REPOS): TreeFileKind | null {
  const lower = relativePath.toLowerCase()
  if (lower.endsWith('.excalidraw')) return 'canvas'
  if (lower.endsWith('.pdf')) return 'pdf'
  if (spreadsheetFormat(lower)) return 'spreadsheet'
  if (!lower.endsWith('.md')) return null
  const repo = workItemRepoOf(relativePath)
  return repo === '' || (repo !== null && isRepo(repo)) ? 'workItem' : 'note'
}

/** A Workspace's Repos as an `IsRepo`, found on disk (`findRepos`). */
export async function repoPredicate(
  root: string,
  options: FindReposOptions = {},
): Promise<IsRepo> {
  const names = new Set((await findRepos(root, options)).map((repo) => repo.path))
  return (name) => names.has(name)
}

const ALWAYS_HIDDEN_FOLDERS = new Set(['node_modules'])

/** Names hidden wherever they appear: dotfiles (including `.git`), `node_modules` and `*.assets` folders. */
function isHiddenName(name: string, isFolder: boolean): boolean {
  if (name.startsWith('.')) return true
  return isFolder && (ALWAYS_HIDDEN_FOLDERS.has(name) || name.endsWith('.assets'))
}

const IGNORE_FILES = ['.gitignore', '.ignore']

/** The ignore rules of one folder, matched against paths relative to that folder. */
interface IgnoreScope {
  base: string
  rules: Ignore
}

function isIgnored(scopes: IgnoreScope[], path: string, isFolder: boolean): boolean {
  return scopes.some(({ base, rules }) => {
    const local = base ? path.slice(base.length + 1) : path
    return rules.ignores(isFolder ? `${local}/` : local)
  })
}

const byName = (a: TreeNode, b: TreeNode) =>
  a.name.localeCompare(b.name, undefined, { numeric: true, sensitivity: 'base' })

export interface BuildTreeOptions {
  /**
   * This window’s Work Items, for search and links: an `ItemStore` or a lazy
   * loader. None when omitted, or `null` as when the database is unavailable.
   */
  items?: import('./sqliteWorkItems').ItemStore | null | (() => Promise<import('./sqliteWorkItems').ItemStore | null>)
  fs?: Partial<WorkspaceFs>
  readTimeoutMs?: number
  /**
   * Which files to keep, and as what kind; the Explorer's `classify` by default.
   * The link resolver widens it to images, under the same hide rules.
   */
  classify?: (relativePath: string, isRepo: IsRepo) => string | null
  /** The Workspace's `.project-manager.json`; read from the root when not given. */
  settings?: WorkspaceSettings
  /** The Workspace's Repos; found from the root when not given. */
  isRepo?: IsRepo
  /**
   * A Workspace-relative folder to build the tree of instead of the whole
   * Workspace, under its own ignore rules only: a Repo's tree, which the home
   * repo's `.gitignore` (listing the Repos) would otherwise hide. Paths stay
   * Workspace-relative. A folder that can't be read comes back unavailable.
   */
  from?: string
}

/** Files that leave a folder as good as empty: the Finder's `.DS_Store`, and the placeholders that make git track a folder. */
const EMPTY_FOLDER_FILES = new Set(['.DS_Store', '.gitkeep', '.keep'])

/**
 * Builds the Explorer tree for a Workspace: folders, notes, canvases and Work
 * Items only. A folder with nothing to show is left out, except an empty one
 * (Work Item 183: New Folder makes them) and the root `notes/` folder. Reads only; never writes. A folder that can't be read in
 * time is kept and marked unavailable rather than failing the whole tree. A
 * folder `.project-manager.json` excludes is left out and never read, and so
 * is a candidate Repo its `repos` list leaves unchecked (Work Item 135).
 */
export async function buildTree(root: string, options: BuildTreeOptions = {}): Promise<TreeFolder> {
  const fs = { ...nodeFs, ...options.fs }
  const timeoutMs = options.readTimeoutMs ?? DEFAULT_READ_TIMEOUT_MS
  // Through the Workspace's mounts, so a Repo outside it is walked by `<name>/…` (Work Item 139).
  const absolute = (relative: string) => locate(root, relative)
  const settings = options.settings ?? (await readWorkspaceSettings(root, { fs, readTimeoutMs: timeoutMs }))
  /** The Workspace's Repos, found from the root's entries once the walk has read them. */
  let isRepo: IsRepo = options.isRepo ?? NO_REPOS

  async function readIgnoreScope(relative: string): Promise<IgnoreScope | null> {
    const texts = await Promise.all(
      IGNORE_FILES.map((name) =>
        withTimeout(fs.readFile(join(absolute(relative), name), 'utf8'), timeoutMs, name).catch(() => ''),
      ),
    )
    const text = texts.join('\n')
    return text.trim() ? { base: relative, rules: ignore().add(text) } : null
  }

  /** The folders with nothing in them, not counting `EMPTY_FOLDER_FILES`. */
  const empty = new Set<string>()

  async function walk(relative: string, parentScopes: IgnoreScope[]): Promise<TreeFolder> {
    const name = relative.split('/').pop() ?? ''
    let entries: Dirent[]
    try {
      entries = await withTimeout(fs.readdir(absolute(relative), { withFileTypes: true }), timeoutMs, relative)
    } catch (error) {
      if (relative === '') throw error
      return { kind: 'folder', name, path: relative, children: [], unavailable: true }
    }
    if (entries.every((entry) => EMPTY_FOLDER_FILES.has(entry.name))) empty.add(relative)
    /** Once `repos` is set, a candidate it doesn't list is never walked (Work Item 135): only its `.git` was read, to know it is one. */
    let unlisted = new Set<string>()
    if (relative === '') {
      const found = { fs, readTimeoutMs: timeoutMs, settings, entries }
      if (!options.isRepo) isRepo = await repoPredicate(root, found)
      unlisted = unlistedCandidates(settings, await findCandidateNames(root, found))
    }
    const ownScope = await readIgnoreScope(relative)
    const scopes = ownScope ? [...parentScopes, ownScope] : parentScopes

    const childPath = (entry: Dirent) => (relative ? `${relative}/${entry.name}` : entry.name)
    const visible = entries.filter(
      (entry) =>
        !isHiddenName(entry.name, entry.isDirectory()) &&
        !isExcluded(settings, childPath(entry)) &&
        !(entry.isDirectory() && unlisted.has(entry.name)) &&
        !isIgnored(scopes, childPath(entry), entry.isDirectory()),
    )

    const folders = (await Promise.all(visible.filter((e) => e.isDirectory()).map((e) => walk(childPath(e), scopes))))
      // The root notes/ folder stays even while empty, so a new Note has somewhere to go.
      .filter((folder) => folder.unavailable || folder.children.length > 0 || empty.has(folder.path) || folder.path === NOTES_FOLDER)
    const files: TreeNode[] = visible
      .filter((e) => e.isFile())
      .flatMap((e) => {
        const kind = (options.classify ?? classify)(childPath(e), isRepo) as TreeFileKind | null
        return kind ? [{ kind, name: e.name, path: childPath(e) }] : []
      })
    return { kind: 'folder', name, path: relative, children: [...folders.sort(byName), ...files.sort(byName)] }
  }

  // A Repo's own tree never walks the root, so its Repos are found up front.
  if (options.from && !options.isRepo) isRepo = await repoPredicate(root, { fs, readTimeoutMs: timeoutMs, settings })
  return walk(options.from ?? '', [])
}
