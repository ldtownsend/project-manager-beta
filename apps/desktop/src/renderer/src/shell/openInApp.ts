import type { DockviewApi } from 'dockview-react'
import { useEffect } from 'react'
import { newBoardItem, newBrowserItem } from './items'
import { openItem } from './tabs'

/**
 * Opens what Claude asks to show with `open_in_app` (#47), from any Terminal
 * or Chat in this window, by the same rule as a click in the Explorer: jump to
 * its tab or open it in the current group, or to the side. The Board goes to
 * the Board tab used last; a web page opens a new Browser Tab.
 */
export function useOpenInApp(tabArea: DockviewApi | null) {
  useEffect(() => {
    if (!tabArea) return
    return window.desktop.on('shell.open', ({ item, toSide }) => {
      openItem(tabArea, item.kind === 'board' ? newBoardItem() : item.kind === 'browser' ? newBrowserItem(item.url) : item, { toSide })
    })
  }, [tabArea])
}
