import type { DockviewApi, IDockviewPanel } from 'dockview-react'
import { useEffect, useReducer, useState } from 'react'
import type { ContextChip } from '../../../shared/api'
import { filesIn } from '../../../shared/tree'
import { browserPageIn, flushPendingSaves, selectionIn, spreadsheetIn } from '../onScreen'
import { displayName, fileTitle, sameItem, type BrowserItem, type FileItem, type PanelParams } from '../shell/items'
import { lastActiveTab } from '../shell/tabs'
import { repoWorkItemLabel } from '../workItems/repos'
import { followDraft, useWorkItems } from '../workItems/useWorkItems'
import { forgetStartChips, startChipsOf, type SelectionChip } from './startChips'

// Context chips (#45): what's on screen, attached to a Chat message so Claude
// knows what "this" means. The last focused tab that isn't a Terminal or Chat
// rides along with every message until removed; `@` and drops add more, for
// one message. A Browser Tab can only be that last focused tab (Work Item 39).

/** What a chip names: a Workspace file, or a Browser Tab's page. */
export type ChipItem = FileItem | BrowserItem

/**
 * A chip as the Chat shows it: named by `label`, and where it is, a path or URL, by `address`.
 * `panelId` marks the one following the last focused tab; `selection`, one the Chat was
 * started with from a selection (Work Item 216), which its label names the lines of.
 */
export interface ChipView {
  item: ChipItem
  label: string
  address: string
  panelId?: string
  selection?: SelectionChip['selection']
}

const itemOf = (panel: IDockviewPanel | undefined) => (panel?.params as PanelParams | undefined)?.item

/** The tab a message refers to without being told: the last focused one that isn't a Terminal or Chat. */
function lastOnScreenTab(api: DockviewApi): IDockviewPanel | undefined {
  return lastActiveTab(api, (panel) => {
    const kind = itemOf(panel)?.kind
    return kind !== 'terminal' && kind !== 'chat'
  })
}

/**
 * What a tab's chip names: its file, when it is a note, Work Item, canvas, PDF
 * or Spreadsheet, or its page, when it is a Browser Tab with one. A Board or
 * New tab names nothing.
 */
function chipItem(panel: IDockviewPanel | undefined): ChipItem | null {
  const item = itemOf(panel)
  if (item?.kind === 'browser') return item.url ? item : null
  return item && 'path' in item ? item : null
}

/**
 * The Context chips of one Chat: the chip following the last focused tab,
 * then any added with `@` or a drop. `take` hands over what a message carries.
 */
export function useContextChips(api: DockviewApi, chatId: string) {
  const chipView = useChipView()
  /** The selection a Chat was started from (Work Item 216), until the first message takes it. */
  const [started, setStarted] = useState(() => startChipsOf(chatId))
  /** The last focused non-Claude tab, and whether its chip was removed. Focusing another brings a chip back. */
  const [auto, setAuto] = useState(() => ({ panelId: lastOnScreenTab(api)?.id, removed: false }))
  const [added, setAdded] = useState<FileItem[]>([])
  useEffect(() => window.desktop.on('workItems.sync.changed', event => {
    if (!event.rekeyed) return
    const follow = <T extends FileItem>(item: T) => item.kind === 'workItem' ? { ...item, path: followDraft(item.path, event) } : item
    setAdded(current => current.map(follow))
    setStarted(current => current.map(chip => ({ ...chip, item: follow(chip.item) })))
  }), [])
  // Tabs are renamed and moved under the Chat (a Work Item's title, say): show their current names.
  const [, rerender] = useReducer((n: number) => n + 1, 0)

  useEffect(() => {
    const follow = () => {
      const panelId = lastOnScreenTab(api)?.id
      setAuto((current) => (current.panelId === panelId ? current : { panelId, removed: false }))
    }
    follow()
    const listeners = [api.onDidActivePanelChange(follow), api.onDidRemovePanel(follow), api.onDidLayoutChange(rerender)]
    return () => listeners.forEach((listener) => listener.dispose())
  }, [api])

  // A Browser Tab's chip is named after its page, which retitles the tab as it navigates.
  const autoPanel = auto.panelId ? api.getPanel(auto.panelId) : undefined
  useEffect(() => {
    const listener = autoPanel?.api.onDidTitleChange(rerender)
    return () => listener?.dispose()
  }, [autoPanel])

  // The file a Chat was started from is named once, by its chip with the selection.
  const autoItem = auto.removed ? null : chipItem(autoPanel)
  const autoShown = autoItem && !started.some((chip) => sameItem(chip.item, autoItem)) ? autoItem : null
  const chips: ChipView[] = [
    ...started.map((chip) => selectionChipView(chipView(chip.item), chip)),
    ...(autoShown ? [{ ...chipView(autoShown, autoPanel?.title), panelId: auto.panelId }] : []),
    ...added
      .filter((item) => !sameItem(autoShown ?? undefined, item) && !started.some((chip) => sameItem(chip.item, item)))
      .map((item) => chipView(item)),
  ]
  const dropStarted = () => {
    forgetStartChips(chatId)
    setStarted([])
  }

  return {
    chips,
    add(item: FileItem) {
      setAdded((current) => (current.some((other) => sameItem(other, item)) ? current : [...current, item]))
    },
    remove(chip: ChipView) {
      if (chip.selection) dropStarted()
      else if (chip.panelId) setAuto((current) => ({ ...current, removed: true }))
      else setAdded((current) => current.filter((item) => !sameItem(item, chip.item)))
    },
    /**
     * What the message being sent carries: once pending saves are written, so
     * Claude reads what's on screen, and a note's selection, or a
     * Spreadsheet's sheet, selection and cells, or a Browser Tab's page, is taken. Chips
     * added for this message go; the one following the focused tab stays.
     */
    take(): Promise<ContextChip[]> {
      const sending = chips
      setAdded([])
      if (started.length > 0) dropStarted()
      return flushPendingSaves().then(() =>
        sending.flatMap((chip): ContextChip[] => {
          // A save can rename a Work Item after its title: send where its tab holds it now.
          const item = (chip.panelId && chipItem(api.getPanel(chip.panelId))) || chip.item
          if (item.kind === 'browser') {
            const page = chip.panelId ? browserPageIn(chip.panelId) : null
            return [{ kind: 'browser', ...(page ?? { url: item.url, title: chip.label }) }]
          }
          if (item.kind === 'spreadsheet') {
            const onScreen = chip.panelId ? spreadsheetIn(chip.panelId) : null
            return [onScreen ? { kind: 'spreadsheet', path: item.path, ...onScreen } : { kind: 'spreadsheet', path: item.path }]
          }
          // The selection a Chat was started from, as it was then: the note's may have moved on.
          if (chip.selection && (item.kind === 'note' || item.kind === 'workItem')) return [{ kind: item.kind, path: item.path, selection: chip.selection }]
          if (item.kind !== 'note') return [{ kind: item.kind, path: item.path }]
          const selection = chip.panelId ? selectionIn(chip.panelId) : null
          return [selection ? { kind: 'note', path: item.path, selection } : { kind: 'note', path: item.path }]
        }),
      )
    },
  }
}

/** A chip with the selection a Chat was started from: its file's name, then the lines, `Plan, lines 3–5`. */
function selectionChipView(view: ChipView, { selection }: SelectionChip): ChipView {
  const { startLine, endLine } = selection
  const lines = startLine === endLine ? `line ${startLine}` : `lines ${startLine}–${endLine}`
  return { ...view, label: `${view.label}, ${lines}`, address: `${view.address}:${startLine}`, selection }
}

/**
 * Names a chip as the Explorer does: a note, canvas or Spreadsheet by its file
 * name, a Work Item `#42 Title`, after its Repo's name when it is a Repo's
 * (`alpha #42 Title`, Work Item 131); a Browser Tab by its tab's title (its page's),
 * or its URL until it has one. Its address is its path, or its page's URL.
 */
function useChipView() {
  const workItems = useWorkItems()
  return (item: ChipItem, tabTitle?: string): ChipView => {
    if (item.kind === 'browser') return { item, label: tabTitle || item.url, address: item.url }
    const checked = item.kind === 'workItem' ? workItems?.find((c) => c.path === item.path) : undefined
    return { item, label: checked ? repoWorkItemLabel(checked) : fileTitle(item), address: item.path }
  }
}

/** A file `@` can add. */
export interface MentionOption {
  item: FileItem
  label: string
}

/** The `@name` being typed at the end of the message, if any. */
export function mentionQuery(draft: string): string | undefined {
  return /(?:^|\s)@([^\s@]*)$/.exec(draft)?.[1]
}

/** The files (notes, Work Items, canvases, PDFs, Spreadsheets) `@query` matches, read when typing `@` starts. */
export function useMentionOptions(query: string | undefined): MentionOption[] {
  const chipView = useChipView()
  const [files, setFiles] = useState<FileItem[]>([])
  const items = useWorkItems()
  const mentioning = query !== undefined
  useEffect(() => {
    if (!mentioning) return
    let current = true
    void window.desktop.workspace.tree().then((tree) => current && setFiles(filesIn(tree).map(({ kind, path }): FileItem => ({ kind, path }))))
    return () => {
      current = false
    }
  }, [mentioning])
  if (query === undefined) return []
  const wanted = query.toLowerCase()
  return [...files.filter(file => file.kind !== 'workItem'), ...(items ?? []).map(({ path }) => ({ path, kind: 'workItem' as const }))]
    .map((item) => ({ item, label: chipView(item).label }))
    .filter((option) => option.label.toLowerCase().includes(wanted) || displayName(option.item.path).toLowerCase().includes(wanted))
    .slice(0, 8)
}
