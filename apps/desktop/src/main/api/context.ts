import { randomUUID } from 'node:crypto'
import { stat } from 'node:fs/promises'
import { basename, resolve } from 'node:path'
import type { MoveResult, OpenResult, TreeFolder, WorkspaceInfo } from '../../shared/api'
import { holdsWorkItems } from '../../shared/tree'
import { WORK_ITEMS_FOLDER, workItemRepoOf } from '../../shared/workItems'
import type { BackendOptions } from '../backend'
import { mountsOf, onMountsChanged, pathInside, unmountAppFolders } from '../fileSystem'
import type { WorkItemsSettings } from '../../shared/workItemsBackend'
import { findRepos, readWorkspaceSettings, readWorkItemsSettings, WORKSPACE_SETTINGS_FILE } from '../repos'
import { copyInto, newFileIn, newFolderIn } from '../explorerFiles'
import { assetsFolderOf } from '../images'
import { moveFile } from '../moves'
import { createStateStore } from '../stateStore'
import { watchWorkspace, type WorkspaceWatcher } from '../watcher'
import { buildTree, repoPredicate } from '../workspaceTree'
import { createWorkspaceFiles } from './files'

const MAX_RECENT = 10

export type StateStore = ReturnType<typeof createStateStore>

/** What the backend's own services hear of the open Workspaces. */
export interface WorkspaceEvents {
  /** Awaited before the window hears of the Workspace, so what it mounts is there for the first path resolved. */
  opened(root: string): Promise<void>
  /** Files changed, by the app or outside it. */
  changed(root: string, paths: string[]): void
  /** A window's Workspace's Work Items settings, read as it opens and again whenever `.project-manager.json` changes outside the app. */
  workItemsSettings(windowId: number, settings: WorkItemsSettings): void
}

/**
 * What every API group shares: the backend's options and state store, which
 * Workspace each window holds, and the file operations (`./files`, plus
 * moves) that go through a window's watcher so the app's own changes aren't
 * echoed as outside ones.
 */
export function createBackendContext(options: BackendOptions, workspaceEvents: WorkspaceEvents) {
  const now = options.now ?? (() => new Date())
  const store = createStateStore(options.userDataDir)
  const windows = new Map<number, WorkspaceInfo>()
  /**
   * Every window that has asked for its API, Workspace or not (Work Item 160):
   * the per-machine events (`settings.changed`, `connections.changed`,
   * `readAloud.changed`) go to all of them, so the Welcome window's Settings
   * stay in step with the Workspace windows'. Workspace events go by `windows`.
   */
  const openWindows = new Set<number>()
  /** The token each window's page loads `pm-file:` URLs under, and the Workspace folder each token serves. */
  const fileTokens = new Map<number, string>()
  const fileRoots = new Map<string, string>()
  /** Each window's watch on its Workspace folder, which pushes `workspace.changed`. */
  const watchers = new Map<number, WorkspaceWatcher>()
  /** Each window's subscription to its Workspace's mounts (Work Item 139). */
  const mountSubscriptions = new Map<number, () => void>()
  // A cloud-only folder's read can't be cancelled, so requests made while one is running share it.
  const treesInFlight = new Map<string, Promise<TreeFolder>>()
  const files = createWorkspaceFiles(options, watchers)

  async function rememberRecent(workspace: WorkspaceInfo) {
    await store.update((state) => ({
      ...state,
      recentWorkspaces: [
        { ...workspace, lastOpened: now().toISOString() },
        ...state.recentWorkspaces.filter((w) => w.path !== workspace.path),
      ].slice(0, MAX_RECENT),
    }))
  }

  async function reloadSync(id: number) {
    const workspace = windows.get(id)
    if (!workspace) return
    const settings = await readWorkItemsSettings(workspace.path, options)
    if (workspace === windows.get(id)) workspaceEvents.workItemsSettings(id, settings)
  }

  async function giveWorkspace(windowId: number, workspace: WorkspaceInfo) {
    windows.set(windowId, workspace)
    const token = randomUUID()
    fileTokens.set(windowId, token)
    fileRoots.set(token, workspace.path)
    const watcher = watchWorkspace(
      workspace.path,
      (paths) => {
        options.host.send(windowId, 'workspace.changed', { paths })
        if (paths.includes(WORKSPACE_SETTINGS_FILE)) void reloadSync(windowId)
      },
      (paths) => workspaceEvents.changed(workspace.path, paths),
    )
    watchers.set(windowId, watcher)
    // Repos outside the Workspace are watched too, following `.project-manager.json` as it changes.
    watcher.setMounts(mountsOf(workspace.path))
    mountSubscriptions.set(windowId, onMountsChanged(workspace.path, (mounts) => watcher.setMounts(mounts)))
    // Read before anything else runs, so the first path resolved already goes through the mounts.
    await readWorkspaceSettings(workspace.path, options, (settings) => {
      if (workspace === windows.get(windowId)) workspaceEvents.workItemsSettings(windowId, settings)
    })
    await workspaceEvents.opened(workspace.path)
    options.host.workspaceOpened(windowId, workspace.path)
  }

  /** Opens a folder for the user acting in `windowId`: here, in the window already holding it, or in a new window. */
  async function openFromWindow(windowId: number, requested: string): Promise<OpenResult> {
    const path = resolve(requested)
    const isFolder = await stat(path).then((s) => s.isDirectory(), () => false)
    if (!isFolder) return { status: 'notFound', path }

    const workspace: WorkspaceInfo = { path, name: basename(path) }
    await rememberRecent(workspace)

    const holder = [...windows].find(([, w]) => w.path === path)?.[0]
    if (holder === windowId) return { status: 'opened', workspace }
    if (holder !== undefined) {
      options.host.focusWindow(holder)
      return { status: 'openedInOtherWindow', workspace }
    }
    if (!windows.has(windowId)) {
      await giveWorkspace(windowId, workspace)
      return { status: 'opened', workspace }
    }
    await giveWorkspace(options.host.openWindow(path), workspace)
    return { status: 'openedInOtherWindow', workspace }
  }

  /** Forgets a closed window's Workspace, file token and watch, so the Workspace can open elsewhere. */
  function forgetWindow(windowId: number) {
    const held = windows.get(windowId)?.path
    windows.delete(windowId)
    openWindows.delete(windowId)
    const token = fileTokens.get(windowId)
    if (token) fileRoots.delete(token)
    fileTokens.delete(windowId)
    watchers.get(windowId)?.close()
    watchers.delete(windowId)
    mountSubscriptions.get(windowId)?.()
    mountSubscriptions.delete(windowId)
    if (held !== undefined && ![...windows.values()].some(({ path }) => path === held)) unmountAppFolders(held)
  }

  /** Tells the windows on `root` that the app is writing these paths itself; call what it returns once the write has ended. */
  function beginOwnWriteIn(root: string, paths: string[], content: string | Uint8Array): () => void {
    const holding = [...windows].filter(([, workspace]) => workspace.path === root)
    const ended = holding.flatMap(([windowId]) => paths.map((path) => watchers.get(windowId)?.beginOwnWrite(path, content)))
    return () => ended.forEach((end) => end?.())
  }

  function requireWorkspace(windowId: number): WorkspaceInfo {
    const workspace = windows.get(windowId)
    if (!workspace) throw new Error('No Workspace is open in this window')
    return workspace
  }

  function treeOf(root: string): Promise<TreeFolder> {
    const running = treesInFlight.get(root)
    if (running) return running
    const build = buildTree(root, options).finally(() => treesInFlight.delete(root))
    treesInFlight.set(root, build)
    return build
  }

  /** Whether `path` is a root of the Files tree (the Workspace, or a Repo) or a `work-items/` folder, which are never moved or deleted from the Explorer. */
  async function isKeptFolder(root: string, path: string): Promise<boolean> {
    if (path === '' || path === WORK_ITEMS_FOLDER) return true
    const [first, second, ...rest] = path.split('/')
    if (rest.length > 0 || !first) return false
    const isRepo = (await repoPredicate(root, options))(first)
    return isRepo && (second === undefined || second === WORK_ITEMS_FOLDER)
  }

  /**
   * Renames or moves a file the app's way: its `.assets` folder along, every
   * path link to it rewritten, recent notes and canvases following it, and none of it
   * reported as an outside change.
   * A folder moves with everything in it (Work Item 182); a root or a `work-items/` folder never does.
   */
  async function moveWorkspaceFile(context: ItemContext, from: string, to: string): Promise<MoveResult> {
    const root = context.root()
    if (await isKeptFolder(root, from)) throw new Error(`${from || 'The Workspace'} can't be moved`)
    if (await isKeptFolder(root, to)) throw new Error(`${to} can't be replaced`)
    const watcher = watchers.get(context.windowId)
    const result = await moveFile(root, from, to, {
      write: (path, text) => files.writeWorkspaceFile(context, path, text),
      movingAway: (path) => watcher?.recordOwnRemoval(path),
      arriving: (path, bytes) => watcher?.recordOwnWrite(path, bytes),
      folderArriving: (path) => watcher?.recordOwnFolder(path),
      tree: options,
      workItems: context.optionalItems,
    })
    const moved = (path: string) => (path === from ? result.path : path.startsWith(`${from}/`) ? `${result.path}${path.slice(from.length)}` : path)
    const follow = (recent: Record<string, string[]>) => ({ ...recent, [root]: (recent[root] ?? []).map(moved) })
    await store.update((state) => ({
      ...state,
      recentNotes: follow(state.recentNotes),
      recentCanvases: follow(state.recentCanvases),
    }))
    return result
  }

  /**
   * Delete from the Explorer: the file and its `.assets` folder to the OS
   * trash, and out of recent notes and canvases. A folder goes with everything
   * in it (Work Item 182); a root or a `work-items/` folder never goes. A Work
   * Item goes through `workItems.delete` instead, which clears its children's Parent first.
   */
  async function deleteWorkspaceFile(context: WindowContext, path: string): Promise<void> {
    const root = context.root()
    const repo = workItemRepoOf(path)
    if (path.startsWith(`${WORK_ITEMS_FOLDER}/`) || (repo && (await repoPredicate(root, options))(repo))) {
      throw new Error('A Work Item is deleted from the Board or its tab')
    }
    if (await isKeptFolder(root, path)) throw new Error(`${path || 'The Workspace'} can't be deleted`)
    const isA = (kind: 'file' | 'folder', relative: string) =>
      stat(pathInside(root, relative)).then((s) => (kind === 'file' ? s.isFile() : s.isDirectory()), () => false)
    const isFolder = await isA('folder', path)
    if (!isFolder && !(await isA('file', path))) throw new Error(`${path} no longer exists`)
    await files.trashWorkspaceFile(context, path)
    const assets = assetsFolderOf(path)
    if (!isFolder && (await isA('folder', assets))) await files.trashWorkspaceFile(context, assets)
    const forget = (recent: Record<string, string[]>) => ({ ...recent, [root]: (recent[root] ?? []).filter((p) => p !== path && !p.startsWith(`${path}/`)) })
    await store.update((state) => ({
      ...state,
      recentNotes: forget(state.recentNotes),
      recentCanvases: forget(state.recentCanvases),
    }))
  }

  /** Refuses a `work-items/` folder as a place to make or paste something: a Markdown file there is taken for a Work Item, not a note. */
  async function checkPlace(root: string, folder: string): Promise<void> {
    const repos = (await findRepos(root, options)).map((repo) => repo.path)
    if (holdsWorkItems(folder, repos)) throw new Error('Nothing is added to a work-items/ folder from the Explorer')
  }

  /**
   * New File… and New Folder… (Work Item 183). Like `writeNewWorkspaceFile`,
   * not recorded as the app's own, nor is a copy: every view may hear of it.
   */
  async function createInWorkspace(context: WindowContext, folder: string, name: string, kind: 'file' | 'folder'): Promise<string> {
    const root = context.root()
    await checkPlace(root, folder)
    if (kind === 'file') return newFileIn(root, folder, name)
    if (name.trim().toLowerCase() === WORK_ITEMS_FOLDER && (await isKeptFolder(root, folder))) {
      throw new Error('A Repo’s work-items/ path is kept for its Work Items, which aren’t files')
    }
    return newFolderIn(root, folder, name)
  }

  /** Copy then Paste (Work Item 183): duplicates a file or folder into `folder`. A root, a `work-items/` folder and a Work Item are never copied. */
  async function copyInWorkspace(context: WindowContext, from: string, folder: string): Promise<string> {
    const root = context.root()
    await checkPlace(root, folder)
    if (await isKeptFolder(root, from)) throw new Error(`${from || 'The Workspace'} can't be copied`)
    const repo = workItemRepoOf(from)
    if (repo === '' || (repo && (await repoPredicate(root, options))(repo))) throw new Error('A Work Item can’t be copied: its ID is its own')
    return copyInto(root, from, folder)
  }

  return {
    options,
    now,
    store,
    windows,
    openWindows,
    fileTokens,
    fileRoots,
    openFromWindow,
    forgetWindow,
    beginOwnWriteIn,
    requireWorkspace,
    treeOf,
    ...files,
    async editWorkspaceFile(context: WindowContext, path: string, edit: (text: string | null) => string) {
      await files.editWorkspaceFile(context, path, edit)
      if (path === WORKSPACE_SETTINGS_FILE) await reloadSync(context.windowId)
    },
    moveWorkspaceFile,
    deleteWorkspaceFile,
    createInWorkspace,
    copyInWorkspace,
  }
}

export type BackendContext = ReturnType<typeof createBackendContext>

/** One window's view of the shared context: what an API group is built from. */
export type ItemContext = WindowContext & {
  items(): Promise<import('../sqliteWorkItems').ItemStore>
  /** Loads the store when `work-items.db` is open, or resolves to null when unavailable. */
  optionalItems(): Promise<import('../sqliteWorkItems').ItemStore | null>
}

export interface WindowContext {
  windowId: number
  shared: BackendContext
  /** The window's Workspace folder; throws when the window holds none. */
  root(): string
}

export function windowContext(shared: BackendContext, windowId: number): WindowContext {
  return { windowId, shared, root: () => shared.requireWorkspace(windowId).path }
}
