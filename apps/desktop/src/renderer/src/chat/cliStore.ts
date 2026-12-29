import { useSyncExternalStore } from 'react'
import type { ClaudeCli } from '../../../shared/api'

/**
 * The installed `claude`, shared by every Chat tab rather than held per tab,
 * so closing its outdated warning takes the warning off all of them at once
 * (Work Item 110). Each Chat that opens asks again, so a `claude` installed or
 * updated while the app runs still shows up.
 */
let cli: ClaudeCli | null = null
/** The version the user closed the warning on, while the main process is still storing it. */
let dismissedHere: string | undefined
const listeners = new Set<() => void>()

/** Keeps the snapshot's identity when the answer hasn't changed, so Chats don't re-render for nothing. */
const unchanged = (next: ClaudeCli) => cli !== null && JSON.stringify(cli) === JSON.stringify(next)

function publish(found: ClaudeCli) {
  const next = found.status === 'found' && found.version === dismissedHere ? { ...found, warningDismissed: true } : found
  if (unchanged(next)) return
  cli = next
  for (const listener of listeners) listener()
}

function subscribe(listener: () => void): () => void {
  listeners.add(listener)
  void window.desktop.chat.cli().then(publish)
  return () => {
    listeners.delete(listener)
  }
}

/** The installed `claude`, or null until the main process has answered. */
export function useClaudeCli(): ClaudeCli | null {
  return useSyncExternalStore(subscribe, () => cli)
}

/** Closes the outdated warning on every Chat, and on this machine until another `claude` is installed. */
export function dismissCliWarning(): void {
  if (cli?.status !== 'found') return
  dismissedHere = cli.version
  publish(cli)
  void window.desktop.chat.dismissCliWarning()
}
