// Where each Repo's States come from (ADR 0009), read from the Workspace's
// `.project-manager.json` and the database's cached Azure DevOps processes,
// with each ADO type's field definitions beside its States (ADR 0016).

import { stateSources, type RepoStates, type StateSources, type WorkspaceStates } from '../shared/workItems'
import { resolveRepoWorkItems, type WorkItemsSettings } from '../shared/workItemsBackend'
import type { WorkItemDb } from './workItemDb'
import { readWorkItemsSettings, readWorkspaceSettings, type WorkspaceSettings } from './repos'

/** The Workspace's States (Work Item 226): its `.project-manager.json`'s `states`, or the default, with why when a bad list was set aside. */
export async function readWorkItemStates(root: string): Promise<WorkspaceStates> {
  return (await readWorkspaceSettings(root)).states
}

/**
 * Where each Repo's States come from (ADR 0009): a Local Repo's are the
 * Workspace's `states`; an Azure DevOps Repo's are its project's process, as
 * the database has it cached (`ado_process_cache`). Without the database, or
 * before the first pull, an ADO Repo's States are not loaded, never the Local
 * ones: nothing may then be put in a State its process could refuse.
 * `settings` and `workItems` save reading the file again.
 */
export async function readStateSources(
  root: string,
  settings?: WorkspaceSettings,
  cache: { db?: WorkItemDb | null; settings?: WorkItemsSettings } = {},
): Promise<StateSources> {
  const backends = cache.settings ?? (await readWorkItemsSettings(root))
  const repos: Record<string, RepoStates> = Object.create(null)
  for (const repo of Object.keys(backends.repos)) {
    const config = resolveRepoWorkItems(backends, repo)
    if (config.backend !== 'ado') continue
    const types = (cache.db?.isOpen() && cache.db.processCache.get(config.org, config.project)?.process.types) || {}
    repos[repo] = {
      backend: 'ado',
      process: Object.fromEntries(Object.entries(types).map(([type, info]) => [type, info?.states ?? null])),
      fields: Object.fromEntries(Object.entries(types).flatMap(([type, info]) => (info ? [[type, info.fields]] : []))),
    }
  }
  return stateSources((settings?.states ?? (await readWorkItemStates(root))).states, repos)
}
