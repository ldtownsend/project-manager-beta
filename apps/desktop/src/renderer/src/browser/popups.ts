import type { DockviewPanelApi, DockviewApi } from 'dockview-react'
import type { WebviewTag } from 'electron'
import { useEffect, type RefObject } from 'react'
import { itemPanel } from '../shell/tabs'
import { newBrowserItem } from '../shell/items'

/**
 * A Browser Tab's popups (Work Item 36): when its page opens a link in a new
 * tab, or calls `window.open` without a size, main says so with the page's
 * guest id, and the tab whose `<webview>` that is opens the URL as a new
 * Browser Tab beside it, in its own Tab group. A background tab opens without
 * taking the group's front. Sized popups (sign-in) are main's: child windows.
 */
export function useBrowserPopups(api: DockviewPanelApi, containerApi: DockviewApi, webview: RefObject<WebviewTag | null>) {
  useEffect(
    () =>
      window.desktop.on('browser.popup', ({ guestId, url, background }) => {
        const view = webview.current
        // Before the guest has attached there is no id to ask for, and no page to have opened anything.
        let id: number | undefined
        try {
          id = view?.getWebContentsId()
        } catch {
          return
        }
        if (id !== guestId) return
        const group = api.group
        containerApi.addPanel({
          ...itemPanel(containerApi, newBrowserItem(url)),
          position: { referenceGroup: group, index: group.panels.indexOf(group.activePanel!) + 1 },
          inactive: background,
        })
      }),
    [api, containerApi, webview],
  )
}
