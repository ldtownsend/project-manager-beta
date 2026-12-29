import { createHash } from 'node:crypto'
import { watch, type FSWatcher } from 'node:fs'
import { access, readFile, stat } from 'node:fs/promises'
import { sep } from 'node:path'
import { WORKSPACE_SETTINGS_FILE } from '../shared/api'
import { locate } from './fileSystem'

/** How long to gather file events before reporting them, so one save (or one `git checkout`) is one report. */
const BATCH_MS = 50

export interface WorkspaceWatcher {
  /**
   * Remembers what the app itself is writing to `path`, text or bytes (an
   * .xlsx), so the write that follows is never reported as an outside change.
   * Call before writing.
   */
  recordOwnWrite(path: string, content: string | Uint8Array): void
  /**
   * The same, for a write that takes time (a file opened, emptied and filled):
   * call before writing, and call what it returns once the write has ended,
   * whether or not it worked. While the write is under way the file is not
   * judged, since it may be empty or half written and would look like someone
   * else's; it is judged once the write has ended.
   */
  beginOwnWrite(path: string, content: string | Uint8Array): () => void
  /**
   * Remembers that the app itself is moving a file or folder away from
   * `path` (a rename), so its going is never reported as an outside change
   * while nothing is there. Call before moving.
   */
  recordOwnRemoval(path: string): void
  /**
   * Remembers a folder the app itself made or moved to `path`; it is the app's
   * own while a folder is there, and so is each file in it not modified since.
   */
  recordOwnFolder(path: string): void
  /**
   * Watches each Repo mounted outside the Workspace too (Work Item 139),
   * reporting its paths as `<name>/<path>`; a mount no longer given is dropped.
   */
  setMounts(mounts: ReadonlyMap<string, string>): void
  close(): void
}

/**
 * Dotfiles and dotfolders (`.git` above all) and `node_modules` change
 * constantly and are never shown. The one dotfile reported is the Workspace's
 * own `.project-manager.json`, whose hand edits change which Repos there are (Work Item 135).
 */
function isHidden(path: string): boolean {
  if (path === WORKSPACE_SETTINGS_FILE) return false
  return path.split('/').some((part) => part.startsWith('.') || part === 'node_modules')
}

/**
 * Watches a whole Workspace folder and reports Workspace-relative paths (with
 * `/`) that were added, changed, removed or renamed. A folder's path stands
 * for everything in it.
 *
 * It watches folders, not single files: Claude Code's Write and Edit replace
 * a file by renaming a new one over it, which a watch on the old file misses.
 * The app's own writes are recognised by remembering a hash of the last bytes
 * written per path and comparing it with what is on disk, which is robust to
 * however many events the operating system raises for one write. Bytes, not
 * text: two binary files can read as the same text (Work Item 80).
 */
export function watchWorkspace(
  root: string,
  onChange: (paths: string[]) => void,
  /** Hears of every change, the app's own writes included. */
  onAnyChange?: (paths: string[]) => void,
): WorkspaceWatcher {
  /** The hash of what the app last wrote to each path. */
  const ownWrites = new Map<string, string>()
  /** How many of the app's own writes to each path are under way. */
  const writing = new Map<string, number>()
  /** Paths that changed while the app was writing them, to judge once the write has ended. */
  const judgeAfterWrite = new Set<string>()
  const ownRemovals = new Set<string>()
  /** Each folder the app made or moved into place, with when, in the file system's milliseconds. */
  const ownFolders = new Map<string, number>()
  const pending = new Set<string>()
  let timer: NodeJS.Timeout | undefined
  let closed = false

  const report = (path: string) => {
    if (isHidden(path)) return
    pending.add(path)
    clearTimeout(timer)
    timer = setTimeout(() => void flush(), BATCH_MS)
  }
  /** A recursive watch on one folder, reporting each path under `prefix` (`''` for the root). */
  function watchFolder(folder: string, prefix: string): FSWatcher | undefined {
    try {
      const watcher = watch(folder, { recursive: true }, (_type, filename) => {
        if (!filename) return
        const path = filename.toString().split(sep).join('/')
        report(prefix ? `${prefix}/${path}` : path)
      })
      // The folder itself vanished or became unreadable; nothing more to see there.
      watcher.on('error', () => watcher.close())
      return watcher
    } catch {
      // A folder that can't be watched still opens; it just won't update live.
      return undefined
    }
  }
  const watcher = watchFolder(root, '')
  /** The watch on each mounted Repo, by name. */
  const mountWatchers = new Map<string, { folder: string; watcher: FSWatcher | undefined }>()

  /** A path the app moved away, or one inside it: its own while nothing is there; whatever appears there next is someone else's. */
  async function isOwnRemoval(path: string): Promise<boolean> {
    const removed = [...ownRemovals].find((r) => path === r || path.startsWith(`${r}/`))
    if (removed === undefined) return false
    const there = await access(locate(root, path)).then(() => true, () => false)
    if (there) ownRemovals.delete(removed)
    return !there
  }

  /**
   * A folder the app made or moved, or a path inside one that is unchanged
   * since: on Linux, Node's recursive watch reports each file of a folder that
   * arrives, where macOS reports only the folder. A rename keeps a file's
   * modified time, so anything written there afterwards is someone else's.
   */
  async function isOwnFolder(path: string): Promise<boolean> {
    const folder = [...ownFolders.keys()].find((f) => path === f || path.startsWith(`${f}/`))
    if (folder === undefined) return false
    const isFolder = await stat(locate(root, folder)).then((s) => s.isDirectory(), () => false)
    if (!isFolder) {
      ownFolders.delete(folder)
      return false
    }
    if (path === folder) return true
    const modified = await stat(locate(root, path)).then((s) => s.mtimeMs, () => undefined)
    return modified !== undefined && modified <= ownFolders.get(folder)!
  }

  /** Whether the app is writing `path` now. If so it is left for now, and judged when the write has ended. */
  function beingWritten(path: string): boolean {
    if (!writing.has(path)) return false
    judgeAfterWrite.add(path)
    return true
  }

  async function isOwnWrite(path: string): Promise<boolean> {
    for (;;) {
      if (beingWritten(path)) return true
      const written = ownWrites.get(path)
      if (written === undefined) return (await isOwnFolder(path)) || isOwnRemoval(path)
      const onDisk = await readFile(locate(root, path)).catch(() => undefined)
      // The app began writing it while it was being read: what was read may be half a file.
      if (beingWritten(path)) return true
      // The app wrote it again, start to end, while it was being read: look again.
      if (ownWrites.get(path) !== written) continue
      // Gone: whatever is made there next is someone else's.
      if (onDisk === undefined) ownWrites.delete(path)
      return onDisk !== undefined && hashOf(onDisk) === written
    }
  }

  async function flush() {
    const paths = [...pending]
    pending.clear()
    const own = await Promise.all(paths.map(isOwnWrite))
    if (closed) return
    const outside = paths.filter((_, i) => !own[i])
    if (outside.length > 0) onChange(outside)
    onAnyChange?.(paths)
  }

  return {
    recordOwnWrite: (path, content) => ownWrites.set(path, hashOf(content)),
    beginOwnWrite(path, content) {
      ownWrites.set(path, hashOf(content))
      writing.set(path, (writing.get(path) ?? 0) + 1)
      let ended = false
      return () => {
        if (ended) return
        ended = true
        const left = (writing.get(path) ?? 1) - 1
        if (left > 0) writing.set(path, left)
        else writing.delete(path)
        // Whatever happened to the file meanwhile is judged now, against what the app meant to leave there.
        if (left === 0 && judgeAfterWrite.delete(path) && !closed) report(path)
      }
    },
    recordOwnRemoval: (path) => {
      // A folder takes what is in it along, so what the app last wrote there is no longer expected on disk.
      for (const known of [ownWrites, ownFolders]) {
        for (const key of [...known.keys()]) if (key === path || key.startsWith(`${path}/`)) known.delete(key)
      }
      ownRemovals.add(path)
    },
    recordOwnFolder: (path) => {
      ownFolders.set(path, Date.now())
      ownRemovals.delete(path)
    },
    setMounts(mounts) {
      if (closed) return
      for (const [name, { folder, watcher: w }] of mountWatchers) {
        if (mounts.get(name) !== folder) {
          w?.close()
          mountWatchers.delete(name)
          // The Repo under that name changed or went: whatever views show of it is stale.
          report(name)
        }
      }
      for (const [name, folder] of mounts) {
        if (mountWatchers.has(name)) continue
        mountWatchers.set(name, { folder, watcher: watchFolder(folder, name) })
        report(name)
      }
    },
    close() {
      closed = true
      clearTimeout(timer)
      watcher?.close()
      for (const { watcher: w } of mountWatchers.values()) w?.close()
    },
  }
}

/** A file's content as the watcher remembers it: a hash of its bytes, text as UTF-8. */
function hashOf(content: string | Uint8Array): string {
  return createHash('sha256').update(content).digest('hex')
}
