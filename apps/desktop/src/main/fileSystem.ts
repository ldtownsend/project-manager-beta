import * as fsp from 'node:fs/promises'
import { isAbsolute, join, relative, resolve, sep } from 'node:path'

/**
 * The file operations the Workspace core uses. Tests can swap in slow or
 * failing versions, as a cloud-only folder (iCloud, OneDrive, Dropbox) behaves.
 */
export interface WorkspaceFs {
  readdir: typeof fsp.readdir
  readFile: typeof fsp.readFile
}

export const nodeFs: WorkspaceFs = { readdir: fsp.readdir, readFile: fsp.readFile }

/** Reading a cloud-only file downloads it first, which can take a while. */
export const DEFAULT_READ_TIMEOUT_MS = 15_000

export class ReadTimeoutError extends Error {
  constructor(what: string, ms: number) {
    super(`Reading ${what} took longer than ${ms} ms`)
  }
}

export function withTimeout<T>(promise: Promise<T>, ms: number, what: string): Promise<T> {
  let timer: NodeJS.Timeout | undefined
  const timeout = new Promise<never>((_, reject) => {
    timer = setTimeout(() => reject(new ReadTimeoutError(what, ms)), ms)
  })
  return Promise.race([promise, timeout]).finally(() => clearTimeout(timer))
}

/**
 * The name a Workspace's paths reach its Agent Workspace's files by (ADR 0010). It holds a NUL, which no file or
 * folder can be named, so it never stands for one of the user's: a path under it that isn't mounted reaches nothing.
 */
export const AGENT_WORKSPACE_MOUNT = '\0chat-files'

/**
 * Where each Workspace's Repos that live outside it are mounted (Work Item
 * 139): a Repo's name at the Workspace root stands for its folder on disk, so
 * `<name>/<path>` names `<folder>/<path>`. Keyed by the Workspace root, filled
 * by `readWorkspaceSettings` whenever it reads `.project-manager.json`, so
 * every path resolved here sees the file as it last was. A Repo inside the
 * Workspace needs no mount: its name is its folder.
 */
const mountsByRoot = new Map<string, ReadonlyMap<string, string>>()
const mountListeners = new Map<string, Set<(mounts: ReadonlyMap<string, string>) => void>>()
const NO_MOUNTS: ReadonlyMap<string, string> = new Map()
/** Folders of the app's own that a Workspace's paths reach under a name too, such as its Agent Workspace. Kept apart, so reading the Workspace's settings doesn't drop them. */
const appMountsByRoot = new Map<string, Map<string, string>>()

/** Records the outside Repos of a Workspace, by name → absolute folder, telling the watchers of that Workspace when they change. */
export function setMounts(root: string, mounts: ReadonlyMap<string, string>): void {
  const before = mountsByRoot.get(root) ?? NO_MOUNTS
  const same = before.size === mounts.size && [...mounts].every(([name, folder]) => before.get(name) === folder)
  if (same) return
  mountsByRoot.set(root, new Map(mounts))
  tellMounts(root)
}

/** Lets a Workspace's paths reach a folder of the app's own as `<name>/<path>`, telling the watchers of that Workspace when that is news. */
export function mountAppFolder(root: string, name: string, folder: string): void {
  const mounts = appMountsByRoot.get(root) ?? new Map<string, string>()
  if (mounts.get(name) === folder) return
  appMountsByRoot.set(root, mounts.set(name, folder))
  tellMounts(root)
}

/** Lets go of the app's own folders of a Workspace no window holds any more: opening it mounts them again. */
export function unmountAppFolders(root: string): void {
  if (appMountsByRoot.delete(root)) tellMounts(root)
}

function tellMounts(root: string): void {
  for (const listener of mountListeners.get(root) ?? []) listener(mountsOf(root))
}

/** The folders a Workspace's paths reach outside it, by name → absolute folder: its outside Repos, once its settings have been read, and the app's own. */
export function mountsOf(root: string): ReadonlyMap<string, string> {
  const repos = mountsByRoot.get(root) ?? NO_MOUNTS
  const own = appMountsByRoot.get(root)
  return own ? new Map([...repos, ...own]) : repos
}

/** Calls `listener` whenever the Workspace's mounts change; returns the unsubscribe. */
export function onMountsChanged(root: string, listener: (mounts: ReadonlyMap<string, string>) => void): () => void {
  const listeners = mountListeners.get(root) ?? new Set()
  mountListeners.set(root, listeners)
  listeners.add(listener)
  return () => {
    listeners.delete(listener)
  }
}

/** The mount a Workspace-relative path is under, and the rest of the path, or null when it is under the root itself. */
function mountOf(root: string, path: string): { folder: string; rest: string } | null {
  const slash = path.indexOf('/')
  const name = slash === -1 ? path : path.slice(0, slash)
  const folder = mountsOf(root).get(name)
  return folder === undefined ? null : { folder, rest: slash === -1 ? '' : path.slice(slash + 1) }
}

/**
 * The absolute path of a Workspace-relative path (`/` separators), through
 * the Workspace's mounts, with no check that it stays inside: for paths the
 * app made itself. `''` is the root.
 */
export function locate(root: string, path: string): string {
  const mount = mountOf(root, path)
  return mount ? join(mount.folder, ...mount.rest.split('/').filter(Boolean)) : join(root, ...path.split('/').filter(Boolean))
}

/** What a path points at, through any symlink; one that can't be resolved, such as a folder that's gone, stands for itself. */
export const realPath = (path: string): Promise<string> => fsp.realpath(path).catch(() => path)

/** The absolute path of a Workspace-relative path, refusing any path that leaves the Workspace or its Repos. */
export function pathInside(root: string, path: string): string {
  if (isAbsolute(path)) throw new Error(`${path} is outside the Workspace`)
  const mount = mountOf(root, path.split(sep).join('/'))
  const base = mount ? mount.folder : root
  const full = resolve(base, mount ? mount.rest : path)
  const inside = relative(base, full)
  if ((inside === '' && !mount) || inside.startsWith('..') || isAbsolute(inside)) {
    throw new Error(`${path} is outside the Workspace`)
  }
  return full
}

/**
 * The Workspace-relative path (`/` separators) of an absolute path: under the
 * root, or under one of the Workspace's mounts as `<name>/<rest>`. Each is
 * tried as given and by its real path, since tools report either. Null when
 * the path is in neither.
 */
export async function workspaceRelative(root: string, absolute: string): Promise<string | null> {
  const bases: [string, string][] = [[root, ''], ...[...mountsOf(root)].map(([name, folder]): [string, string] => [folder, name])]
  const real = async (p: string) => fsp.realpath(p).catch(() => p)
  const absolutes = [...new Set([absolute, await real(absolute)])]
  for (const [base, prefix] of bases) {
    for (const b of new Set([base, await real(base)])) {
      for (const a of absolutes) {
        const inside = relative(b, a)
        if (inside === '' || inside.startsWith('..') || isAbsolute(inside)) continue
        const posixInside = inside.split(sep).join('/')
        return prefix ? `${prefix}/${posixInside}` : posixInside
      }
    }
  }
  return null
}

/**
 * The folder a Chat or Terminal runs claude in (Work Item 61): `''` is the
 * Workspace root (the home repo), anything else a Workspace-relative folder
 * such as a Repo, refused when it leaves the Workspace or isn't a folder.
 */
export async function workspaceFolder(root: string, folder: string): Promise<string> {
  if (folder === '') return root
  const full = pathInside(root, folder)
  const isFolder = await fsp.stat(full).then((s) => s.isDirectory(), () => false)
  if (!isFolder) throw new Error(`${folder} is not a folder in the Workspace`)
  return full
}
