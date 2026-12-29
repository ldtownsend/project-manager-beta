import { setCommandBindings } from '@pm/editor-ui/commands'
import { useEffect } from 'react'

/**
 * Applies the keyboard shortcuts kept on this machine to this window's command
 * registry (Work Item 163): at startup, and whenever any window changes them
 * (`settings.changed`), so a new chord works in every window at once.
 */
export function useApplyCommandBindings() {
  useEffect(() => {
    let current = true
    window.desktop.app.settings().then((settings) => current && setCommandBindings(settings.commandBindings), () => {})
    const stop = window.desktop.on('settings.changed', (settings) => setCommandBindings(settings.commandBindings))
    return () => {
      current = false
      stop()
    }
  }, [])
}
