import type { DockviewApi } from 'dockview-react'
import { createContext, useContext, useEffect, useState } from 'react'
import type { PanelParams } from '../shell/items'
import { NO_OPEN_WORK_ITEMS, openWorkItems, type OpenWorkItems, type TabShown } from '../shell/openWorkItems'
import { recentTabIds } from '../shell/tabs'

/** The Work Items open in the Board's window, for its cards, box headers and rows to highlight (#202, Work Item 248). */
export const OpenWorkItemsContext = createContext<OpenWorkItems>(NO_OPEN_WORK_ITEMS)

/**
 * The highlight a Work Item shows, as the `data-highlight` attribute its card, box header or row
 * carries: `strong` for the Work Item Tab used most recently, `light` for any other open one.
 * The look (an accent edge, layered over selection and the done-in-Backlog tint) is in styles.css.
 */
export function useHighlight(path: string): { 'data-highlight'?: 'light' | 'strong' } {
  const { open, strong } = useContext(OpenWorkItemsContext)
  if (strong === path) return { 'data-highlight': 'strong' }
  return open.has(path) ? { 'data-highlight': 'light' } : {}
}

function openWorkItemsOf(api: DockviewApi): OpenWorkItems {
  const tabs = api.panels.map((panel): TabShown => {
    const item = (panel.params as PanelParams | undefined)?.item
    return { id: panel.id, kind: item?.kind, path: item && 'path' in item ? item.path : undefined }
  })
  return openWorkItems(tabs, recentTabIds(api))
}

const sameOpenWorkItems = (a: OpenWorkItems, b: OpenWorkItems) => a.strong === b.strong && a.open.size === b.open.size && [...a.open].every((path) => b.open.has(path))

/**
 * The Work Items open in the window's tab area, kept current as Tabs open, close, are laid
 * out from saved JSON, change what they show, or become active.
 */
export function useOpenWorkItems(api: DockviewApi | null): OpenWorkItems {
  const [current, setCurrent] = useState<OpenWorkItems>(() => (api ? openWorkItemsOf(api) : NO_OPEN_WORK_ITEMS))

  useEffect(() => {
    if (!api) return
    let disposed = false
    // A Work Item Tab follows links, and a moved file's Tab its new path: follow each Tab's params too.
    let paramWatches: { dispose(): void }[] = []
    const update = () => {
      if (disposed) return
      paramWatches.forEach((watch) => watch.dispose())
      paramWatches = api.panels.map((panel) => panel.api.onDidParametersChange(update))
      const next = openWorkItemsOf(api)
      setCurrent((previous) => (sameOpenWorkItems(previous, next) ? previous : next))
    }
    // The activation order is kept by its own listener (`trackActivation`): read it once that has run.
    const updateSoon = () => queueMicrotask(update)
    update()
    const subscriptions = [api.onDidAddPanel(update), api.onDidRemovePanel(updateSoon), api.onDidLayoutFromJSON(update), api.onDidActivePanelChange(updateSoon)]
    return () => {
      disposed = true
      ;[...subscriptions, ...paramWatches].forEach((subscription) => subscription.dispose())
    }
  }, [api])

  return current
}
