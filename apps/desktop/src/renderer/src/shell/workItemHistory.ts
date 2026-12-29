import { pathAfterMove } from '../explorerPaths'

/**
 * The Work Items a tab showed before and after the one it shows now (Work
 * Item 189), as a browser keeps its pages: a link followed adds the one left
 * to `back` and clears `forward`; back and forward move one between them.
 * Paths, most recent last in `back` and next first in `forward`.
 */
export interface WorkItemHistory {
  back: string[]
  forward: string[]
}

export const NO_HISTORY: WorkItemHistory = { back: [], forward: [] }

/** Following a link from `from`. */
export function followed(history: WorkItemHistory, from: string): WorkItemHistory {
  return { back: [...history.back, from], forward: [] }
}

/** Back from `current`: where to, and the history after, or null with nothing to go back to. */
export function wentBack(history: WorkItemHistory, current: string): { path: string; history: WorkItemHistory } | null {
  const path = history.back.at(-1)
  if (path === undefined) return null
  return { path, history: { back: history.back.slice(0, -1), forward: [current, ...history.forward] } }
}

/** Forward from `current`: where to, and the history after, or null with nothing ahead. */
export function wentForward(history: WorkItemHistory, current: string): { path: string; history: WorkItemHistory } | null {
  const path = history.forward[0]
  if (path === undefined) return null
  return { path, history: { back: [...history.back, current], forward: history.forward.slice(1) } }
}

/** The app renamed or moved `from` to `to`: the history follows, as the tab does. */
export function historyAfterMove(history: WorkItemHistory, from: string, to: string): WorkItemHistory {
  const follow = (path: string) => pathAfterMove(path, from, to)
  return { back: history.back.map(follow), forward: history.forward.map(follow) }
}
