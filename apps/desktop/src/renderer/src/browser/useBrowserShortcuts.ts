import { subscribeCommandBindings } from '@pm/editor-ui/commands'
import { useEffect } from 'react'
import { readAloud } from '../readAloud/readAloud'
import { readInProgress } from '../readAloud/keys'
import { browserShortcuts } from './shortcuts'

/**
 * Tells main which keys a Browser Tab's page passes on, and runs each one it
 * passes as a keydown from the focused `<webview>`, so the app's shortcuts
 * act as if the window had the key.
 */
export function useBrowserShortcuts() {
  useEffect(() => {
    let reading = readInProgress(readAloud.getState())
    const tell = () => void window.desktop.app.setBrowserShortcuts(browserShortcuts(reading))
    tell()
    const stopTelling = subscribeCommandBindings(tell)
    // Read aloud's playback keys are the app's only while a read is under way (Work Item 151).
    const stopWatchingReads = readAloud.subscribe(() => {
      const now = readInProgress(readAloud.getState())
      if (now === reading) return
      reading = now
      tell()
    })
    const stopListening = window.desktop.on('browser.shortcut', (shortcut) => {
      const target = document.activeElement ?? document.body
      target.dispatchEvent(new KeyboardEvent('keydown', { ...shortcut, bubbles: true, cancelable: true }))
    })
    return () => {
      stopTelling()
      stopWatchingReads()
      stopListening()
    }
  }, [])
}
