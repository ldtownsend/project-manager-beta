import { useSyncExternalStore } from 'react'

// The Workspace folder's name, published by the window: the UI names the home
// repo (Repo `''`) by it, in the Board's Repo groups and chips and in the Work
// Items views. A store rather than a React context, so the Sidebar, the tabs
// and anything rendered outside the Shell's tree all read the same name.
// `repoName` (workItems/repos.ts) turns a Repo into what the UI calls it.
let workspaceName = ''
const listeners = new Set<() => void>()

export function publishWorkspaceName(name: string) {
  if (name === workspaceName) return
  workspaceName = name
  for (const listener of listeners) listener()
}

export function useWorkspaceName(): string {
  return useSyncExternalStore(
    (listener) => {
      listeners.add(listener)
      return () => listeners.delete(listener)
    },
    () => workspaceName,
  )
}
