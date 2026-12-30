import { useEffect, useState, useSyncExternalStore } from 'react'
import { WORKSPACE_SETTINGS_FILE } from '../../../shared/api'
import { withBoardChange, type BoardSettingsByRepo, type BoardSettingsChange } from '../../../shared/boardSettings'
import { announceChanges, useWorkspaceChanges } from '../workspaceChanges'
import { createOptimisticStore } from './optimisticStore'

const messageOf = (error: unknown) => (error instanceof Error ? error.message.replace(/^Error invoking remote method '[^']+': (Error: )?/, '') : String(error))

/** One for the window, so the Board and Settings build each change on the others'. */
const store = createOptimisticStore<BoardSettingsByRepo>(() => window.desktop.workspace.boardSettings())

/**
 * Each Repo's Board settings (docs/specs/board-settings-custom-fields.md, section 1),
 * kept current with `.project-manager.json`, so a hand edit or a `git pull` shows at once.
 * Null until first read; `repoBoard` gives one Repo's.
 */
export function useBoardSettings() {
  const boards = useSyncExternalStore(store.subscribe, store.value)
  const [problem, setProblem] = useState<string | null>(null)
  useEffect(() => {
    store.refresh()
    window.addEventListener('focus', store.refresh)
    return () => window.removeEventListener('focus', store.refresh)
  }, [])
  useWorkspaceChanges((paths) => {
    if (paths.includes(WORKSPACE_SETTINGS_FILE)) store.refresh()
  })
  return {
    boards,
    /** Why the last change wasn't written. */
    problem,
    save: (repo: string, change: BoardSettingsChange) => {
      setProblem(null)
      store.change(
        (all) => withBoardChange(all, repo, change),
        () => window.desktop.workspace.setRepoBoard(repo, change),
      ).then(
        // The watcher never reports the app's own writes, so every view hears of it here.
        () => announceChanges([WORKSPACE_SETTINGS_FILE]),
        (error: unknown) => setProblem(messageOf(error)),
      )
    },
  }
}
