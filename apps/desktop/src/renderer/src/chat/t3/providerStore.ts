import { useSyncExternalStore } from 'react'
import type { ProviderState } from '../../../../shared/api'

// Whether the Provider is ready, as the main process last said: one for every Chat in the window (Work Item 274).
let state: ProviderState | null = null
const listeners = new Set<() => void>()
let stopListening: (() => void) | undefined

function publish(next: ProviderState | null) {
  state = next
  for (const listener of listeners) listener()
}

/** Back from fixing it elsewhere, perhaps: looked at again. */
function onFocus() {
  if (state?.notReady && !state.signIn && !state.working) void window.desktop.chatProvider.check()
}

function subscribe(listener: () => void): () => void {
  listeners.add(listener)
  if (!stopListening) {
    const off = window.desktop.on('chatProvider.changed', publish)
    window.addEventListener('focus', onFocus)
    stopListening = () => {
      off()
      window.removeEventListener('focus', onFocus)
    }
  }
  // Each Chat that opens asks, which has the main process follow it from then on.
  void window.desktop.chatProvider.state().then(publish, () => {})
  return () => {
    listeners.delete(listener)
    if (listeners.size > 0) return
    stopListening?.()
    stopListening = undefined
  }
}

/** Whether the Provider is ready; null until the main process has answered, and without a T3 to ask. */
export function useProviderState(): ProviderState | null {
  return useSyncExternalStore(subscribe, () => state)
}
