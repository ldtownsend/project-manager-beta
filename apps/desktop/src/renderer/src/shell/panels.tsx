import type { IDockviewPanel, IDockviewPanelProps } from 'dockview-react'
import { useEffect, useRef, useState, type KeyboardEvent, type Ref } from 'react'
import { NewWorkItem } from '../workItems/NewWorkItem'
import {
  fileTitle,
  itemKey,
  newBoardItem,
  newBrowserItem,
  newCalendarItem,
  newChatItem,
  newTerminalItem,
  type FileItem,
  type OpenableItem,
  type PanelParams,
} from './items'
import { useFocusWhenActive } from './focusWhenActive'
import { lastActiveTab, replaceNewTab } from './tabs'
import { folderHints } from './folderHints'
import { KindMark, type MarkedKind } from './marks'

type FileState = { status: 'loading' } | { status: 'ready'; text: string } | { status: 'error'; message: string }

/** A plain read-only view of a file's text, until the real modules (notes, canvases, Work Items) land. */
export function FileView({ params }: IDockviewPanelProps<PanelParams>) {
  const item = params.item
  const path = item && 'path' in item ? item.path : undefined
  const [file, setFile] = useState<FileState>({ status: 'loading' })

  useEffect(() => {
    if (!path) return
    let current = true
    setFile({ status: 'loading' })
    window.desktop.workspace.readFile(path).then(
      (text) => current && setFile({ status: 'ready', text }),
      (error: unknown) => current && setFile({ status: 'error', message: error instanceof Error ? error.message : String(error) }),
    )
    return () => {
      current = false
    }
  }, [path])

  return (
    <div className="h-full overflow-auto">
      {file.status === 'ready' && <pre className="p-4 font-mono text-[12px] whitespace-pre-wrap">{file.text}</pre>}
      {file.status === 'error' && (
        <p role="alert" className="text-muted-foreground p-4">
          Can't read {path}. It may have been moved or deleted.
        </p>
      )}
    </div>
  )
}

/** What a New tab page offers. Later tickets add Work Items and the Board. */
export interface NewTabEntry {
  label: string
  /** The item to open; a function for things made new each time, such as a Terminal. */
  item: OpenableItem | (() => OpenableItem)
  /** The kind whose mark goes before the label (Work Item 144). */
  mark?: MarkedKind
  /** A folder shown muted after the label, when another entry has the same label (Work Item 223). */
  detail?: string
}

/** The section New note heads, ahead of the entries other modules put there. */
const NEW_SECTION = 'New'

export const newTabEntries: { section: string; entries: NewTabEntry[] }[] = [
  {
    section: NEW_SECTION,
    entries: [
      { label: 'Terminal', mark: 'terminal', item: () => newTerminalItem() },
      { label: 'Chat', mark: 'chat', item: () => newChatItem() },
      // Always a new Board tab, unlike the Explorer and ⌘P, which go to the latest one.
      { label: 'Board', mark: 'board', item: newBoardItem },
      // Likewise always a new Calendar tab (Work Item 46).
      { label: 'Calendar', mark: 'calendar', item: newCalendarItem },
      // A Browser Tab waiting for a URL (Work Item 29).
      { label: 'Browser', mark: 'browser', item: () => newBrowserItem() },
    ],
  },
]

const itemOf = (panel: IDockviewPanel | undefined) => (panel?.params as PanelParams | undefined)?.item

const entryButton = 'hover:bg-muted flex w-full items-center gap-1.5 rounded px-2 py-1 text-left'
const highlightedEntry = `${entryButton} bg-muted`
const sectionHeading = 'text-muted-foreground pb-1 text-xs font-semibold tracking-wide uppercase'

/** The New section's entries made by this module, ahead of `newTabEntries`; their labels are what the filter matches. */
const NEW_FILE_LABELS = ['Note', 'Canvas', 'Spreadsheet', 'Work Item'] as const

/**
 * A Chrome-style New tab: what's picked replaces it in place, or jumps to the tab already holding it.
 * Its contents are `NewTabChoices`, which the empty tab area shows too (Work Item 209).
 */
export function NewTabPage({ api, containerApi }: IDockviewPanelProps<PanelParams>) {
  const filterBox = useRef<HTMLInputElement>(null)
  // The filter box has focus whenever this tab is the active one (Work Item 176).
  useFocusWhenActive(api, () => filterBox.current)
  const open = (item: OpenableItem) => {
    const panel = containerApi.getPanel(api.id)
    if (panel) replaceNewTab(containerApi, panel, item)
  }
  return (
    <div className="flex h-full justify-center overflow-auto p-10">
      <div className="w-[32rem] space-y-6">
        <h1 className="text-lg font-semibold">New tab</h1>
        <NewTabChoices
          filterRef={filterBox}
          open={open}
          // The tab used before this New tab, whose Repo a new Work Item goes in by default (Work Item 131).
          activeTab={() => itemOf(lastActiveTab(containerApi, (panel) => panel.id !== api.id && !!itemOf(panel)))}
        />
      </div>
    </div>
  )
}

/**
 * What a New tab page offers, wherever it is shown: on a New tab, and in the empty tab area (Work Item 209).
 * A filter box at the top narrows the New section by substring (the Recent sections stay as they are),
 * the arrow keys move a highlight through what's left, and Enter opens the highlighted entry (Work Item 176).
 * Focusing the filter box is up to the caller, through `filterRef`.
 */
export function NewTabChoices({
  open,
  activeTab,
  filterRef,
}: {
  /** Opens what's picked. */
  open: (item: OpenableItem) => void
  /** The tab whose Repo a new Work Item goes in by default. */
  activeTab: () => OpenableItem | undefined
  filterRef: Ref<HTMLInputElement>
}) {
  const recentNotes = useRecent(() => window.desktop.notes.recent())
  const recentCanvases = useRecent(() => window.desktop.canvases.recent())
  const [filter, setFilter] = useState('')
  const [highlightIndex, setHighlightIndex] = useState(0)
  // Each New entry's button by label, so Enter can press the highlighted one however it is made.
  const buttons = useRef(new Map<string, HTMLButtonElement>())
  const recentOf = (kind: 'note' | 'canvas', paths: string[]): NewTabEntry[] => {
    const hints = folderHints(paths, (path) => fileTitle({ kind, path }))
    return paths.map((path) => {
      const item: FileItem = { kind, path }
      return { label: fileTitle(item), mark: kind, item, detail: hints.get(path) }
    })
  }
  const sections = [
    ...newTabEntries.filter((section) => section.section === NEW_SECTION),
    { section: 'Recent notes', entries: recentOf('note', recentNotes) },
    { section: 'Recent canvases', entries: recentOf('canvas', recentCanvases) },
    ...newTabEntries.filter((section) => section.section !== NEW_SECTION),
  ].filter((section) => section.section === NEW_SECTION || section.entries.length > 0)

  const query = filter.trim().toLowerCase()
  const matches = (label: string) => label.toLowerCase().includes(query)
  const newLabels = [
    ...NEW_FILE_LABELS,
    ...newTabEntries.filter((section) => section.section === NEW_SECTION).flatMap((section) => section.entries.map((entry) => entry.label)),
  ]
  const visibleLabels = newLabels.filter(matches)
  const highlighted = visibleLabels[Math.min(highlightIndex, visibleLabels.length - 1)]
  const entryClass = (label: string) => (label === highlighted ? highlightedEntry : entryButton)
  const register = (label: string) => (button: HTMLButtonElement | null) => {
    if (button) buttons.current.set(label, button)
    else buttons.current.delete(label)
  }
  // Marks the highlighted button for the end-to-end tests and styling hooks.
  useEffect(() => {
    for (const [label, button] of buttons.current) {
      if (label === highlighted) button.setAttribute('data-highlighted', '')
      else button.removeAttribute('data-highlighted')
    }
  })
  const onFilterKey = (event: KeyboardEvent<HTMLInputElement>) => {
    if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
      event.preventDefault()
      if (visibleLabels.length === 0) return
      const current = visibleLabels.indexOf(highlighted ?? '')
      const step = event.key === 'ArrowDown' ? 1 : -1
      setHighlightIndex((current + step + visibleLabels.length) % visibleLabels.length)
    } else if (event.key === 'Enter') {
      event.preventDefault()
      if (highlighted) buttons.current.get(highlighted)?.click()
    }
  }

  return (
    <>
      <input
        type="text"
        aria-label="Filter"
        placeholder="Type to filter, ↑↓ to choose, Enter to open"
        className="border-border bg-background w-full rounded border px-2 py-1 outline-none"
        ref={filterRef}
        value={filter}
        onChange={(event) => {
          setFilter(event.target.value)
          setHighlightIndex(0)
        }}
        onKeyDown={onFilterKey}
      />
      {sections.map((section) => (
        <section key={section.section} aria-label={section.section}>
          <h2 className={sectionHeading}>{section.section}</h2>
          {section.section === NEW_SECTION && (
            <>
              {matches('Note') && (
                <NewFile
                  label="Note"
                  mark="note"
                  noun="note"
                  className={entryClass('Note')}
                  buttonRef={register('Note')}
                  create={() => window.desktop.notes.create('')}
                  onCreated={(path) => open({ kind: 'note', path })}
                />
              )}
              {matches('Canvas') && (
                <NewFile
                  label="Canvas"
                  mark="canvas"
                  noun="canvas"
                  className={entryClass('Canvas')}
                  buttonRef={register('Canvas')}
                  create={() => window.desktop.canvases.create('')}
                  onCreated={(path) => open({ kind: 'canvas', path })}
                />
              )}
              {matches('Spreadsheet') && (
                <NewFile
                  label="Spreadsheet"
                  mark="spreadsheet"
                  noun="spreadsheet"
                  className={entryClass('Spreadsheet')}
                  buttonRef={register('Spreadsheet')}
                  create={() => window.desktop.spreadsheets.create()}
                  onCreated={(path) => open({ kind: 'spreadsheet', path })}
                />
              )}
              {matches('Work Item') && (
                <NewWorkItem
                  className={entryClass('Work Item')}
                  label="Work Item"
                  buttonRef={register('Work Item')}
                  activeTab={activeTab}
                  onCreated={(path) => open({ kind: 'workItem', path })}
                />
              )}
              {visibleLabels.length === 0 && <p className="text-muted-foreground px-2 py-1">Nothing matches “{filter.trim()}”.</p>}
            </>
          )}
          <ul>
            {section.entries
              .filter((entry) => section.section !== NEW_SECTION || matches(entry.label))
              .map((entry) => (
                // Keyed by what it opens: two Recent files can share a name (Work Item 223). New entries' labels are unique.
                <li key={typeof entry.item === 'function' || section.section === NEW_SECTION ? entry.label : itemKey(entry.item)}>
                  <button
                    ref={section.section === NEW_SECTION ? register(entry.label) : undefined}
                    type="button"
                    className={section.section === NEW_SECTION ? entryClass(entry.label) : entryButton}
                    onClick={() => open(typeof entry.item === 'function' ? entry.item() : entry.item)}
                  >
                    {entry.mark && <KindMark kind={entry.mark} />}
                    {entry.label}
                    {entry.detail && <span className="text-muted-foreground truncate text-xs">{entry.detail}</span>}
                  </button>
                </li>
              ))}
          </ul>
        </section>
      ))}
    </>
  )
}

/** Recently opened files of one kind, as the main process remembers them. */
function useRecent(load: () => Promise<string[]>): string[] {
  const [paths, setPaths] = useState<string[]>([])
  useEffect(() => {
    let current = true
    load().then(
      (recent) => current && setPaths(recent),
      () => {},
    )
    return () => {
      current = false
    }
  }, [])
  return paths
}

/**
 * Note, Canvas or Spreadsheet on the New tab page: made at once as `Untitled note`,
 * `Untitled canvas` or `Untitled spreadsheet.xlsx` (numbered past any already
 * there) and opened, to be named later in the Explorer; no title is asked for first.
 */
function NewFile({
  label,
  mark,
  noun,
  className,
  buttonRef,
  create,
  onCreated,
}: {
  label: string
  mark: MarkedKind
  noun: string
  className: string
  buttonRef: Ref<HTMLButtonElement>
  create: () => Promise<{ path: string }>
  onCreated: (path: string) => void
}) {
  const [error, setError] = useState<string | null>(null)
  const [creating, setCreating] = useState(false)
  return (
    <>
      <button
        ref={buttonRef}
        type="button"
        className={className}
        disabled={creating}
        onClick={() => {
          setCreating(true)
          create().then(
            ({ path }) => onCreated(path),
            (reason: unknown) => {
              setCreating(false)
              setError(reason instanceof Error ? reason.message : String(reason))
            },
          )
        }}
      >
        <KindMark kind={mark} />
        {label}
      </button>
      {error && (
        <p role="alert" className="text-destructive px-2 pb-1">
          Couldn't create the {noun}: {error}
        </p>
      )}
    </>
  )
}
