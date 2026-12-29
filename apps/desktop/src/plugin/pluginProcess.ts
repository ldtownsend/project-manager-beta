// What the app plugin's processes (hook, tools server and commands) need to know about
// where they run: the Workspace Claude Code is working in, and the app's
// `userData`, where the running app says how to reach it.

import { access, realpath } from 'node:fs/promises'
import { homedir } from 'node:os'
import { basename, dirname, isAbsolute, join, relative, sep } from 'node:path'
import { mountsOf, workspaceRelative } from '../main/fileSystem'
import { findRepos, inMainCheckout, repoOfPath } from '../main/repos'
import type { Repo } from '../shared/api'
import { workItemRepoOf } from '../shared/workItems'

/**
 * The name Electron gives the app's `userData` folder: package.json's `name`
 * (apps/desktop), as `app.getName()` returns it. Change both together.
 */
const ELECTRON_APP_NAME = 'desktop'

/**
 * The app's `userData`. The app passes it to `claude` (PROJECT_MANAGER_USER_DATA,
 * the variable the app itself honours); without the app, it's where Electron
 * keeps it by default, so the running app is still found.
 */
export function userDataDir(env: NodeJS.ProcessEnv = process.env): string {
  if (env.PROJECT_MANAGER_USER_DATA) return env.PROJECT_MANAGER_USER_DATA
  const home = homedir()
  if (process.platform === 'darwin') return join(home, 'Library', 'Application Support', ELECTRON_APP_NAME)
  if (process.platform === 'win32') return join(env.APPDATA ?? join(home, 'AppData', 'Roaming'), ELECTRON_APP_NAME)
  return join(env.XDG_CONFIG_HOME ?? join(home, '.config'), ELECTRON_APP_NAME)
}

/**
 * The Workspace root: the one the app names (PROJECT_MANAGER_WORKSPACE), since a
 * Chat or Terminal in a Repo runs claude there; else the project folder Claude
 * Code was started in, which it tells hooks and plugin servers.
 */
export async function workspaceRoot(cwd?: string, env: NodeJS.ProcessEnv = process.env): Promise<string> {
  const root = env.PROJECT_MANAGER_WORKSPACE || env.CLAUDE_PROJECT_DIR || cwd || process.cwd()
  return realpath(root).catch(() => root)
}

/**
 * The Workspace-relative path of a file if it's a Work Item, else null: in the
 * home repo's `work-items/`, or a Repo's `<repo>/work-items/` (found the way
 * the app finds Repos, so a worktree's copy is not one).
 */
export async function workItemPathOf(root: string, file: string): Promise<string | null> {
  // Finding the Repos reads the settings, which mounts the Repos outside the Workspace (Work Item 139).
  const repos = await findRepos(root)
  const real = await realpathOfNew(file)
  // A Repo mounted under another name wins over the plain Workspace path, even
  // when its folder sits inside the Workspace, so its work-items/ is still seen.
  const path = (await mountedPath(root, real)) ?? (await workspaceRelative(root, real))
  if (path === null) return null
  const repo = workItemRepoOf(path)
  if (repo === null) return null
  if (repo !== '' && !repos.some((found) => found.path === repo)) return null
  return path
}

/**
 * The Repo (of `findRepos(root)`) a folder is in, as the app counts them: a
 * mounted one, or a Repo or its worktree inside the Workspace; a linked worktree
 * elsewhere is its main checkout's. `''` is the home repo, and null is outside
 * them all. A folder added to the Workspace or a git checkout inside it that
 * isn't a checked Repo answers its own folder as `unchecked`, not the home repo.
 */
export async function repoAt(root: string, repos: readonly Repo[], folder: string): Promise<string | null | { unchecked: string }> {
  const real = await realpathOfNew(folder)
  const home = await realpathOfNew(root)
  const mounted = await mountedPath(root, real)
  const path = mounted ?? (real === home ? '' : await workspaceRelative(root, real))
  if (path !== null) {
    const repo = repoOfPath(repos, path)
    if (repo !== '') return repo
    // A folder added to the Workspace is never part of the home repo.
    if (mounted !== null) return { unchecked: mounted.split('/')[0]! }
  }
  // Outside the Workspace, or in the home repo unless a git checkout of its own holds it.
  for (let dir = real; dir !== home; dir = dirname(dir)) {
    if (await access(join(dir, '.git')).then(() => true, () => false)) {
      const main = await inMainCheckout(dir)
      if (main !== null) return repoAt(root, repos, join(main, relative(dir, real)))
      return path === null ? null : { unchecked: dir }
    }
    if (dir === dirname(dir)) break
  }
  return path === null ? null : ''
}

/** `file` as `<mount name>/<rest>` when it is, or is inside, a folder mounted into the Workspace, else null. */
async function mountedPath(root: string, file: string): Promise<string | null> {
  for (const [name, folder] of mountsOf(root)) {
    const base = await realpath(folder).catch(() => folder)
    const inside = relative(base, file)
    if (inside.startsWith('..') || isAbsolute(inside)) continue
    return inside ? `${name}/${inside.split(sep).join('/')}` : name
  }
  return null
}

/**
 * A path's real form when it may not exist yet, as before a Write makes it: the
 * nearest folder above it that does exist, resolved (so macOS's `/var` link
 * matches a realpath'd Workspace root), with the rest of the path put back.
 */
async function realpathOfNew(file: string): Promise<string> {
  const rest: string[] = []
  let folder = file
  for (;;) {
    const real = await realpath(folder).catch(() => null)
    if (real !== null) return join(real, ...rest)
    const parent = dirname(folder)
    if (parent === folder) return file
    rest.unshift(basename(folder))
    folder = parent
  }
}

export async function readStdin(): Promise<string> {
  let text = ''
  for await (const chunk of process.stdin) text += chunk
  return text
}
