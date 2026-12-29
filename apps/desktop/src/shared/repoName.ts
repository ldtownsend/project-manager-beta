// What can name a Repo, for everything that reads `.project-manager.json`: the
// main process's Repo detection and the Work Items backends alike. Pure.

/** Dotfolders (`.git`, `.claude`) and `node_modules` are never Repos. */
export const isRepoFolderName = (name: string): boolean => !name.startsWith('.') && name !== 'node_modules'

/** A Repo's name as `repos` gives it: one folder name, not hidden; null for anything else. */
export function repoName(entry: unknown): string | null {
  if (typeof entry !== 'string') return null
  const name = entry.trim()
  return name && !/[/\\]/.test(name) && isRepoFolderName(name) ? name : null
}
