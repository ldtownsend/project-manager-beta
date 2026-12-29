import { useEffect, useState, useSyncExternalStore } from 'react'
import { WORKSPACE_SETTINGS_FILE } from '../../../shared/api'
import { withAdoDefaultsChanged, type AdoDefaults, type RepoWorkItemsConfig, type WorkItemsSettings } from '../../../shared/workItemsBackend'
import { announceChanges, useWorkspaceChanges } from '../workspaceChanges'
import { createOptimisticStore } from './optimisticStore'

const messageOf = (error: unknown) => (error instanceof Error ? error.message.replace(/^Error invoking remote method '[^']+': (Error: )?/, '') : String(error))

/** One for the window, so every part of Settings builds its next change on the others'. */
const store = createOptimisticStore<WorkItemsSettings>(() => window.desktop.workspace.workItemsSettings())

/**
 * Where each Repo's Work Items live (ADO #569), for Settings: kept current with
 * `.project-manager.json`, so a hand edit or a `git pull` shows at once. A
 * change shows at once too, before main has written it. Null until first read.
 */
export function useWorkItemsSettings() {
  const settings = useSyncExternalStore(store.subscribe, store.value)
  const [problem, setProblem] = useState<string | null>(null)
  useEffect(() => {
    store.refresh()
    window.addEventListener('focus', store.refresh)
    return () => window.removeEventListener('focus', store.refresh)
  }, [])
  useWorkspaceChanges((paths) => {
    if (paths.includes(WORKSPACE_SETTINGS_FILE)) store.refresh()
  })

  const save = (apply: (all: WorkItemsSettings) => WorkItemsSettings, write: () => Promise<void>) => {
    setProblem(null)
    store.change(apply, write).then(
      // The watcher never reports the app's own writes, so every view hears of it here.
      () => announceChanges([WORKSPACE_SETTINGS_FILE]),
      (error: unknown) => setProblem(messageOf(error)),
    )
  }
  return {
    settings,
    /** Why the last change wasn't written. */
    problem,
    saveDefaults: (ado: AdoDefaults) =>
      save(
        (all) => withAdoDefaultsChanged(all, ado),
        () => window.desktop.workspace.setAdoDefaults(ado),
      ),
    saveRepo: (repo: string, config: RepoWorkItemsConfig) =>
      save(
        (all) => ({ ...all, repos: { ...all.repos, [repo]: config } }),
        () => window.desktop.workspace.setRepoWorkItems(repo, config),
      ),
  }
}
