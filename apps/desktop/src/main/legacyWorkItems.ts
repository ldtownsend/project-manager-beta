// The `work-items/*.md` files Work Items used to be kept in (ADR 0011). The app
// writes none; it only reads them for the one-time Local import, and reserves
// their IDs so a new Local Work Item never takes one.

import { readdirSync } from 'node:fs'
import { readdir, readFile } from 'node:fs/promises'
import { idFromFileName, workItemsFolderOf, type WorkItemSource } from '../shared/workItems'
import { locate } from './fileSystem'

/**
 * Every `.md` file directly in one Repo's `work-items/` (`''`: the home repo's),
 * read as text, with Workspace-relative paths; none if the folder doesn't exist.
 */
export async function readLegacyWorkItems(root: string, repo: string): Promise<WorkItemSource[]> {
  const folder = workItemsFolderOf(repo)
  let names: string[]
  try {
    names = (await readdir(locate(root, folder), { withFileTypes: true }))
      .filter((entry) => entry.isFile() && entry.name.toLowerCase().endsWith('.md'))
      .map((entry) => entry.name)
  } catch (error) {
    const code = (error as NodeJS.ErrnoException).code
    if (code === 'ENOENT' || code === 'ENOTDIR') return []
    // A Repo's folder that can't be read leaves out that Repo, not every offer.
    if (repo) return []
    throw error
  }
  const sources = await Promise.all(
    names.map(async (name) => {
      const path = `${folder}/${name}`
      return readFile(locate(root, path), 'utf8').then(
        (text) => ({ path, text }),
        () => null,
      )
    }),
  )
  return sources.filter((source) => source !== null)
}

/** Highest numeric `<id>-` prefix among the legacy files in `repo`, or 0 if none. */
export function highestLegacyId(root: string, repo: string): number {
  try {
    const entries = readdirSync(locate(root, workItemsFolderOf(repo)), { withFileTypes: true })
    let max = 0
    for (const entry of entries) {
      if (!entry.isFile() || !entry.name.toLowerCase().endsWith('.md')) continue
      const id = idFromFileName(entry.name)
      if (id !== null && id > max) max = id
    }
    return max
  } catch {
    return 0
  }
}
