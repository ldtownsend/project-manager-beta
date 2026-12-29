import type { DockviewApi } from 'dockview-react'
import { useEffect } from 'react'
import type { PanelParams } from '../shell/items'
import { closeChat } from './chatStore'

/** Ends a Chat's Session when its tab closes. */
export function useEndChatsOnClose(api: DockviewApi | null) {
  useEffect(() => {
    if (!api) return
    const removals = api.onDidRemovePanel((panel) => {
      const item = (panel.params as PanelParams | undefined)?.item
      if (item?.kind === 'chat') closeChat(item.id)
    })
    return () => removals.dispose()
  }, [api])
}
