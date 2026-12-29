import { useSyncExternalStore } from 'react'
import type { Repo } from '../../../shared/api'

// The window's Repos, for what tabs show of their cwd (Work Item 61). Kept
// outside the panel params, like tabStatus.ts: it is about now, not the tab.

let current: readonly Repo[] = []

const listeners = new Set<() => void>()

/** The window's Repos, as last read. */
export function publishRepos(repos: readonly Repo[]) {
  current = repos
  for (const listener of listeners) listener()
}

export function useRepos(): readonly Repo[] {
  return useSyncExternalStore(
    (listener) => {
      listeners.add(listener)
      return () => listeners.delete(listener)
    },
    () => current,
  )
}
