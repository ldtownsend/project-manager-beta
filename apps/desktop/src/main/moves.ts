import { mkdir, readFile, rename, stat } from 'node:fs/promises'
import { dirname, relative, sep } from 'node:path'
import type { MoveResult } from '../shared/api'
import { filesIn } from '../shared/tree'
import { pathInside } from './fileSystem'
import { assetsFolderOf, rewriteAssetLinks } from './images'
import { rewriteWikiLinks, type PathMove } from './links'
import { findRepos, readWorkspaceSettings } from './repos'
import type { ItemStore } from './sqliteWorkItems'
import { buildTree, type BuildTreeOptions } from './workspaceTree'
import { workItemRepoOf, type WorkItemSections } from '../shared/workItems'

// Renaming and moving a file the app's way (#11, #34): the file, its
// `<stem>.assets` folder with it, and every path wiki link to either rewritten
// across the Workspace and in its Work Items. A folder moves the same way
// (Work Item 182): everything in it comes along, and links into it follow.
// Renames made outside the app aren't followed. Work Items live in the app's
// database (ADR 0011): their links are rewritten there, and a legacy
// `work-items/*.md` file left on disk is never written.

/** How the move writes and tells the folder watcher what it did, so none of it reads as an outside change. */
export interface MoveIo {
  /** Writes a Workspace file the app's way (the backend's `writeWorkspaceFile`). */
  write(path: string, text: string): Promise<unknown>
  /** The app is about to move a file or folder away from `path`. */
  movingAway(path: string): void
  /** The app is about to put a file holding `bytes` at `path`. */
  arriving(path: string, bytes: Uint8Array): void
  /** The app made, or is about to move, a folder to `path`. */
  folderArriving(path: string): void
  tree?: BuildTreeOptions
  /** The Workspace's Work Items, whose sections' links follow the move; none are rewritten without it. */
  workItems?: () => Promise<ItemStore | null>
}

const exists = (full: string) => stat(full).then(() => true, () => false)

/**
 * Every Markdown file a wiki link can sit in: notes and Repo files, under the
 * Explorer's hide rules, in the Workspace and in each Repo under that Repo's
 * own rules, since the home repo's `.gitignore` lists the Repos.
 */
async function markdownFiles(root: string, options: BuildTreeOptions = {}): Promise<string[]> {
  const settings = options.settings ?? (await readWorkspaceSettings(root, options))
  const repos = await findRepos(root, { ...options, settings })
  const names = new Set(repos.map((repo) => repo.path))
  const tree = { ...options, settings, isRepo: options.isRepo ?? ((name: string) => names.has(name)), classify: (path: string) => (/\.md$/i.test(path) ? 'note' : null) }
  const trees = await Promise.all([buildTree(root, tree), ...repos.map((repo) => buildTree(root, { ...tree, from: repo.path }))])
  // A legacy Work Item file, the Home repo's or a Repo's, is left as it is.
  const isLegacyWorkItem = (path: string) => {
    const repo = workItemRepoOf(path)
    return repo === '' || (repo !== null && names.has(repo))
  }
  return [...new Set(trees.flatMap((folder) => filesIn(folder).map((file) => file.path)))].filter((path) => !isLegacyWorkItem(path))
}

/** Checks `to` is a sensible new path: inside the Workspace, a name in every segment, nothing already there. Answers whether `from` is a folder. */
async function checkTarget(root: string, from: string, to: string): Promise<{ isFolder: boolean }> {
  const fromFull = pathInside(root, from)
  const toFull = pathInside(root, to)
  if (from === '' || to.split('/').some((part) => part.trim() === '' || part === '.' || part === '..')) {
    throw new Error(`${to} is not a valid name`)
  }
  const source = await stat(fromFull).catch(() => null)
  if (!source || !(source.isFile() || source.isDirectory())) throw new Error(`${from} no longer exists`)
  if (source.isDirectory() && to.startsWith(`${from}/`)) throw new Error(`${from} can't move into itself`)
  const target = await stat(toFull).catch(() => null)
  // On a disk that ignores case, renaming `plan.md` to `Plan.md` finds the file itself there.
  if (target && target.ino !== source.ino) throw new Error(`${to} already exists`)
  return { isFolder: source.isDirectory() }
}

/**
 * Moves (or renames) a Workspace file to `to`, taking its `<stem>.assets`
 * folder along, then rewrites every path wiki link to either across the
 * Workspace, aliases and headings kept. Image links inside a renamed note
 * follow its assets folder. A folder moves with everything in it, and links
 * into it follow (Work Item 182). Refuses, changing nothing, when `to` is
 * taken, or would put a folder inside itself. Returns the new path and the
 * files whose links were rewritten (at their paths after the move).
 */
export async function moveFile(root: string, from: string, to: string, io: MoveIo): Promise<MoveResult> {
  if (from === to) return { path: to, rewritten: [] }
  const { isFolder } = await checkTarget(root, from, to)
  // Resolve the Work Items store before renaming so a store failure can never leave a move half-completed.
  const store = io.workItems ? await io.workItems() : null
  if (isFolder) return moveFolder(root, from, to, io, store)
  const assets = { from: assetsFolderOf(from), to: assetsFolderOf(to) }
  const hasAssets = await exists(pathInside(root, assets.from))
  if (hasAssets && assets.from.toLowerCase() !== assets.to.toLowerCase() && (await exists(pathInside(root, assets.to)))) {
    throw new Error(`${assets.to} already exists`)
  }
  const moves: PathMove[] = [{ from, to }, ...(hasAssets ? [assets] : [])]

  // The bytes, not their reading as text: a binary file such as an .xlsx is known by them.
  const bytes = await readFile(pathInside(root, from))
  const made = await mkdir(dirname(pathInside(root, to)), { recursive: true })
  if (made) io.folderArriving(relative(root, made).split(sep).join('/'))
  io.movingAway(from)
  io.arriving(to, bytes)
  await rename(pathInside(root, from), pathInside(root, to))
  if (hasAssets) {
    io.movingAway(assets.from)
    io.folderArriving(assets.to)
    await rename(pathInside(root, assets.from), pathInside(root, assets.to))
  }

  return { path: to, rewritten: await rewriteLinks(root, moves, to, hasAssets ? from : null, io, store) }
}

/** A folder and everything in it, renamed in one go; the watcher is told the folder went and arrived, which covers what is inside. */
async function moveFolder(root: string, from: string, to: string, io: MoveIo, store: ItemStore | null): Promise<MoveResult> {
  const made = await mkdir(dirname(pathInside(root, to)), { recursive: true })
  if (made) io.folderArriving(relative(root, made).split(sep).join('/'))
  io.movingAway(from)
  io.folderArriving(to)
  await rename(pathInside(root, from), pathInside(root, to))
  return { path: to, rewritten: await rewriteLinks(root, [{ from, to }], to, null, io, store) }
}

/**
 * Rewrites every path wiki link that `moves` changed, across the Workspace's
 * Markdown; `movedNote` is the note whose own image links follow its assets
 * folder, when one moved. Returns the files written, at their paths now.
 */
async function rewriteLinks(root: string, moves: PathMove[], to: string, movedNote: string | null, io: MoveIo, store: ItemStore | null): Promise<string[]> {
  const rewritten: string[] = []
  for (const path of await markdownFiles(root, io.tree)) {
    const before = await readFile(pathInside(root, path), 'utf8').catch(() => null)
    if (before === null) continue
    const linked = rewriteWikiLinks(before, moves)
    const after = path === to && movedNote !== null ? rewriteAssetLinks(linked, movedNote, to) : linked
    if (after === before) continue
    await io.write(path, after)
    rewritten.push(path)
  }
  if (store) rewritten.push(...rewriteWorkItemLinks(store, moves))
  return rewritten.sort()
}

/**
 * Rewrites the links in each Work Item's sections in the database, saving
 * only those that changed; returns their paths. A section Azure DevOps holds
 * as HTML is left alone, so a rename never converts it to Markdown.
 */
function rewriteWorkItemLinks(store: ItemStore, moves: PathMove[]): string[] {
  const rewritten: string[] = []
  for (const item of store.list()) {
    const sections: WorkItemSections = { ...item.sections }
    let changed = false
    for (const key of Object.keys(sections) as (keyof WorkItemSections)[]) {
      const text = sections[key]
      if (text === undefined || item.bodyFormat?.[key] === 'HTML') continue
      const after = rewriteWikiLinks(text, moves)
      if (after === text) continue
      sections[key] = after
      changed = true
    }
    if (!changed) continue
    store.write(item, { ...item, sections })
    rewritten.push(item.path)
  }
  return rewritten
}
