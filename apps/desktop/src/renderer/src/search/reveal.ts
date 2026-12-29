import type { DockviewApi } from 'dockview-react'
import { useEffect, useEffectEvent } from 'react'
import type { SearchMatch } from '../../../shared/search'
import type { FileItem } from '../shell/items'
import { findItemTab, openItem } from '../shell/tabs'

/** A Search match for a tab to show: the query and where it matched. */
export interface Reveal {
  query: string
  match: SearchMatch
}

/**
 * Matches waiting for their tab to show them, by panel id. A tab just opened
 * hasn't read its file yet, so it takes its match once it's ready.
 */
const pending = new Map<string, Reveal>()
const listeners = new Map<string, (reveal: Reveal) => void>()

/**
 * Opens a Search result by the tab-opening rule (⌘-click to the side) and
 * has its tab scroll to the match and select it.
 */
export function openAtMatch(api: DockviewApi, item: FileItem, reveal: Reveal, { toSide = false } = {}) {
  openItem(api, item, { toSide })
  const panel = findItemTab(api, item)
  if (!panel) return
  const listener = listeners.get(panel.id)
  if (listener) listener(reveal)
  else pending.set(panel.id, reveal)
}

/**
 * Shows Search matches in the tab `panelId` with `show`, from when `ready`
 * (its editor holds the file) on: one asked for before then shows once ready.
 */
export function useReveal(panelId: string, ready: boolean, show: (reveal: Reveal) => void) {
  const onReveal = useEffectEvent(show)
  useEffect(() => {
    if (!ready) return
    const listener = (reveal: Reveal) => onReveal(reveal)
    listeners.set(panelId, listener)
    const waiting = pending.get(panelId)
    if (waiting) {
      pending.delete(panelId)
      listener(waiting)
    }
    return () => {
      if (listeners.get(panelId) === listener) listeners.delete(panelId)
    }
  }, [panelId, ready])
}
