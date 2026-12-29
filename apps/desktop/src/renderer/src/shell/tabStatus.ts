import { useSyncExternalStore } from 'react'

/**
 * What a tab shows about its content beyond the title, kept outside the panel
 * params so it is never saved in the layout: it is about now, not about the
 * tab. A file deleted (or renamed) on disk strikes the title through; a
 * Browser Tab's page gives it a favicon.
 */
const deleted = new Set<string>()
const favicons = new Map<string, string>()
const listeners = new Set<() => void>()

function notify() {
  for (const listener of listeners) listener()
}

const subscribe = (listener: () => void) => {
  listeners.add(listener)
  return () => listeners.delete(listener)
}

export function setTabDeleted(panelId: string, isDeleted: boolean) {
  if (deleted.has(panelId) === isDeleted) return
  if (isDeleted) deleted.add(panelId)
  else deleted.delete(panelId)
  notify()
}

export function useTabDeleted(panelId: string): boolean {
  return useSyncExternalStore(subscribe, () => deleted.has(panelId))
}

/** The favicon a Browser Tab shows, or null to show none. */
export function setTabFavicon(panelId: string, url: string | null) {
  if ((favicons.get(panelId) ?? null) === url) return
  if (url) favicons.set(panelId, url)
  else favicons.delete(panelId)
  notify()
}

export function useTabFavicon(panelId: string): string | null {
  return useSyncExternalStore(subscribe, () => favicons.get(panelId) ?? null)
}
