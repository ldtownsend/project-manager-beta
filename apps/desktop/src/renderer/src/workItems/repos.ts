import type { Repo } from '../../../shared/api'
import { workItemLabel, type CheckedWorkItem } from '../../../shared/workItems'

// Work Items across Repos (Work Item 131): the Work Items tree groups by Repo,
// New Work Item asks which Repo, and a Repo's Work Item is named with its Repo
// wherever `#12` alone would be ambiguous. A Work Item's Repo is `''` for the
// home repo, shown under the Workspace folder's name. Plain functions, no
// React or DOM, so the unit tests can use them; the name itself is in shell/workspaceName.ts.

/** One Repo's Work Items, in the Work Items tree. */
export interface RepoGroup {
  /** `''` for the home repo. */
  repo: string
  items: CheckedWorkItem[]
}

/**
 * Work Items by Repo: one group per Repo holding Work Items, the home repo
 * first, then by Repo name, each in the order given. Null when every Work Item
 * is the home repo's, as in a Workspace with no Repos, which shows no groups.
 */
export function groupByRepo(items: readonly CheckedWorkItem[]): RepoGroup[] | null {
  if (items.every((checked) => checked.repo === '')) return null
  const groups = new Map<string, CheckedWorkItem[]>()
  for (const checked of items) {
    const group = groups.get(checked.repo)
    if (group) group.push(checked)
    else groups.set(checked.repo, [checked])
  }
  return [...groups]
    .map(([repo, grouped]) => ({ repo, items: grouped }))
    .sort((a, b) => (a.repo === '' ? -1 : b.repo === '' ? 1 : a.repo.localeCompare(b.repo)))
}

/** What the UI calls a Repo: its name, or the Workspace folder's name for the home repo. */
export function repoName(repo: string, workspaceName: string): string {
  return repo === '' ? workspaceName : repo
}

/**
 * The Repo a tab is in, for New Work Item's default: the Repo holding its
 * file, or a Chat's or Terminal's cwd. A worktree's Repo for a place in one of
 * its worktrees: a worktree is not a Repo, and its `work-items/` is a branch
 * copy, so the Work Item goes in the Repo's own folder. The home repo (`''`)
 * for anything else.
 */
export function repoOfTab(item: { kind: string; id?: string; path?: string; cwd?: string } | undefined, repos: readonly Repo[]): string {
  const where = item?.path ?? item?.cwd
  if (!where) return ''
  const inside = (folder: string) => where === folder || where.startsWith(`${folder}/`)
  return repos.find((repo) => inside(repo.path) || repo.worktrees.some((worktree) => inside(worktree.path)))?.path ?? ''
}

/** A Work Item's `#42 Title`, after its Repo's name when it is a Repo's: `alpha #42 Title`. */
export function repoWorkItemLabel(checked: CheckedWorkItem): string {
  const label = workItemLabel(checked)
  return checked.repo ? `${checked.repo} ${label}` : label
}
