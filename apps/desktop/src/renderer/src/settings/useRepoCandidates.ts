import { useEffect, useState } from 'react'
import { WORKSPACE_SETTINGS_FILE, type GeneratedBlockWrite, type NewRepoRequest, type PickedRepoFolder, type RepoCandidate } from '../../../shared/api'
import { noticeOf } from '../../../shared/generatedBlocks'
import { announceChanges, latestOnly, useWorkspaceChanges } from '../workspaceChanges'

/**
 * The Workspace's candidate Repos for Settings (Work Item 135), kept current
 * with `.project-manager.json` (edited here or by hand) and with the folders
 * one level down (a repo cloned while the Workspace is open shows up
 * unchecked). Null until first read.
 */
export function useRepoCandidates(): {
  candidates: RepoCandidate[] | null
  check: (name: string, checked: boolean) => Promise<void>
  describe: (name: string, about: string) => Promise<void>
  /** Shows the OS folder picker; null when cancelled. Writes nothing (Work Item 139). */
  pick: () => Promise<PickedRepoFolder | null>
  /** Adds a picked folder to the choices, unchecked. */
  add: (path: string, name: string) => Promise<void>
  /** Takes an added folder out of the choices, and out of the Repos if checked. */
  remove: (name: string) => Promise<void>
  /** Makes a new Repo, on GitHub too when asked, and checks it (Work Item 207). */
  create: (request: NewRepoRequest) => Promise<void>
  /**
   * What the last write did to the home repo's generated blocks (Work Item
   * 138), when it added a block to a file for the first time: "Added the
   * Repos block to the end of AGENTS.md." Null when the last write added none.
   */
  notice: string | null
} {
  const [candidates, setCandidates] = useState<RepoCandidate[] | null>(null)
  const [notice, setNotice] = useState<string | null>(null)
  const [refresh] = useState(() => latestOnly(() => window.desktop.workspace.repoCandidates().then(setCandidates, () => {})))
  useEffect(() => {
    refresh()
    window.addEventListener('focus', refresh)
    return () => window.removeEventListener('focus', refresh)
  }, [refresh])
  useWorkspaceChanges((paths) => {
    // The file itself, or something at the top level (a new clone, a folder gone).
    if (paths.some((path) => path === WORKSPACE_SETTINGS_FILE || !path.includes('/'))) refresh()
  })

  /** After the app's own writes, which the watcher never reports, every view hears of them here: the settings file and any generated block. */
  const changed = (writes: GeneratedBlockWrite[]) => {
    announceChanges([WORKSPACE_SETTINGS_FILE, ...writes.map((write) => write.file)])
    setNotice(noticeOf(writes))
    refresh()
  }
  /** Shows the change at once, before main has written it; a failure reads the file back. */
  const optimistic = (name: string, change: Partial<RepoCandidate>, write: Promise<GeneratedBlockWrite[]>) => {
    setCandidates((all) => all && all.map((c) => (c.name === name ? { ...c, ...change } : c)))
    return write.then(changed, (error: unknown) => {
      refresh()
      throw error
    })
  }
  return {
    candidates,
    notice,
    check: (name, checked) => optimistic(name, { checked }, window.desktop.workspace.checkRepo(name, checked)),
    describe: (name, about) => optimistic(name, { about }, window.desktop.workspace.describeRepo(name, about)),
    pick: () => window.desktop.workspace.pickRepoFolder(),
    add: (path, name) => window.desktop.workspace.addRepoFolder(path, name).then(changed),
    create: (request) => window.desktop.workspace.createRepo(request).then(changed),
    remove: (name) => {
      setCandidates((all) => all && all.filter((c) => c.name !== name))
      return window.desktop.workspace.removeRepoFolder(name).then(changed, (error: unknown) => {
        refresh()
        throw error
      })
    },
  }
}
