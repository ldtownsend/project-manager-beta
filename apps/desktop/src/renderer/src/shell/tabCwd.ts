import type { Repo } from '../../../shared/api'

// Where a Chat or Terminal runs claude (Work Item 61): the Workspace root (the
// home repo, cwd `''`), one of its Repos, or one of a Repo's worktrees (Work Item 59). The cwd is kept in the tab's item, so
// a restored tab reopens in the same Repo; the Repos themselves (names, branches)
// are about now, so they live in repoStore.ts, published by the window as it refreshes them.
// Plain functions, no React, so the unit tests can use them.

/** A folder a new Chat or Terminal can run in. */
export interface CwdChoice {
  /** Workspace-relative; `''` for the Workspace root. */
  cwd: string
  name: string
  branch: string | null
  /** For a worktree, the name of the Repo it is a worktree of. */
  worktreeOf?: string
}

/**
 * The home repo first, named after the Workspace, then each Repo followed by
 * its worktrees, named by their Workspace-relative folder. Just the home repo
 * when there are no Repos.
 */
export function cwdChoices(workspaceName: string, repos: readonly Repo[]): CwdChoice[] {
  return [
    { cwd: '', name: workspaceName, branch: null },
    ...repos.flatMap((repo): CwdChoice[] => [
      { cwd: repo.path, name: repo.name, branch: repo.branch },
      ...repo.worktrees.map((worktree) => ({ cwd: worktree.path, name: worktree.path, branch: worktree.branch, worktreeOf: repo.name })),
    ]),
  ]
}

/**
 * Where a Chat about a file runs (Work Item 216): the Repo or worktree the
 * file is in, the innermost when one sits inside another, or `''`, the home
 * repo, for a file of the Workspace's own.
 */
export function cwdOfFile(repos: readonly Repo[], path: string): string {
  const folders = repos.flatMap((repo) => [repo.path, ...repo.worktrees.map((worktree) => worktree.path)])
  return folders.filter((folder) => path.startsWith(`${folder}/`)).sort((a, b) => b.length - a.length)[0] ?? ''
}

/**
 * What a tab shows of its cwd: the Repo's name and branch, or for a worktree
 * its Repo's name and the worktree's branch; null for the Workspace root, which shows nothing.
 */
export function cwdLabel(repos: readonly Repo[], cwd: string | undefined): string | null {
  if (!cwd) return null
  const label = (name: string, branch: string | null) => (branch ? `${name} ⎇ ${branch}` : name)
  for (const repo of repos) {
    if (repo.path === cwd) return label(repo.name, repo.branch)
    const worktree = repo.worktrees.find((w) => w.path === cwd)
    if (worktree) return label(repo.name, worktree.branch)
  }
  return cwd
}

/** The open Claude Sessions run in one folder, as the Explorer lists them (Work Item 62). */
export interface SessionGroup<S> {
  /** Workspace-relative; `''` for the Workspace root. */
  cwd: string
  name: string
  sessions: S[]
}

/**
 * The open Sessions by the folder they run in, in the order of `choices` (home
 * first, then each Repo), each keeping its own order. A folder with none open is
 * left out; one that is no longer a Repo comes last, named by its path.
 */
export function sessionGroups<S extends { cwd: string }>(sessions: readonly S[], choices: readonly CwdChoice[]): SessionGroup<S>[] {
  const groups = new Map<string, SessionGroup<S>>(choices.map((choice) => [choice.cwd, { cwd: choice.cwd, name: choice.name, sessions: [] }]))
  for (const session of sessions) {
    let group = groups.get(session.cwd)
    if (!group) groups.set(session.cwd, (group = { cwd: session.cwd, name: session.cwd, sessions: [] }))
    group.sessions.push(session)
  }
  return [...groups.values()].filter((group) => group.sessions.length > 0)
}
