// Pure, with no tab-area or DOM code, so a unit test can run it (Work Item 248).

/** A Tab as `openWorkItems` sees it: its dockview id, and the kind and path of what it shows. */
export interface TabShown {
  id: string
  /** The kind of item it shows, as `OpenableItem['kind']`; none for a New tab page. */
  kind?: string
  path?: string
}

/** The Work Items open in Tabs, as the Board highlights them (#202, Work Item 248). */
export interface OpenWorkItems {
  /** Every Work Item open in a Tab, Previews included: the light highlight. */
  open: ReadonlySet<string>
  /** The Work Item of the Tab used most recently, Boards passed over: the strong highlight. */
  strong: string | null
}

export const NO_OPEN_WORK_ITEMS: OpenWorkItems = { open: new Set(), strong: null }

/**
 * The open Work Items of `tabs`, with the strong one picked by `recent`, Tab ids by when they
 * were last active, most recent last. A Board becoming active changes nothing; any other Tab
 * that isn't a Work Item leaves none strong.
 */
export function openWorkItems(tabs: readonly TabShown[], recent: readonly string[]): OpenWorkItems {
  const open = new Set(tabs.flatMap(({ kind, path }) => (kind === 'workItem' && path !== undefined ? [path] : [])))
  for (const id of [...recent].reverse()) {
    const tab = tabs.find((t) => t.id === id)
    if (!tab || tab.kind === 'board') continue
    return { open, strong: tab.kind === 'workItem' ? (tab.path ?? null) : null }
  }
  return { open, strong: null }
}
