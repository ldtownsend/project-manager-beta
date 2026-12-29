import { getCommand, getCommandBindingIn } from '@pm/editor-ui/commands'
import { useCommandBindings } from '@pm/editor-ui/commands/react'
import { GlobalSearchPalette, type PaletteAction, type PaletteFile, type PaletteSelection } from '@pm/editor-ui/search'
import type { PaletteCommand } from '@pm/editor-ui/search/commands'
import { formatShortcut } from '@pm/editor-ui/shortcut'
import type { DockviewApi } from 'dockview-react'
import type { TreeFolder } from '../../../shared/api'
import { webAddressIn } from '../../../shared/browser'
import { filesIn, spreadsheetFormat } from '../../../shared/tree'
import { displayName, newBoardItem, newBrowserItem, newCalendarItem, type FileItem } from '../shell/items'
import { openItem, openSettings } from '../shell/tabs'
import { SETTINGS_SECTIONS, type SettingsSectionId } from '../settings/sections'
import type { ShellCommand } from '../shell/useShellCommands'
import { useWorkItems, workItemLabel } from '../workItems/useWorkItems'
import { openAtMatch } from './reveal'

/** Stand for the Board and the Calendar among ⌘P's files; no file has these paths. */
const BOARD = '\0board'
const CALENDAR = '\0calendar'
/** Likewise one entry per Settings section, "Settings: Calendar", which opens the Settings Tab on it (Work Item 158). */
const SETTINGS = '\0settings:'
const settingsPath = (section: SettingsSectionId) => `${SETTINGS}${section}`

/** Content matches ⌘P shows under the name matches: a few files, a few lines each. */
const CONTENT_FILES = 5
const CONTENT_MATCHES_PER_FILE = 3

/**
 * ⌘P: Hubble's GlobalSearchPalette over the Workspace. Opens notes, canvases,
 * Work Items and the Board by name, runs commands (after "/", or by name), and
 * shows a few content matches below the name matches. A web address typed in
 * it opens in a Browser Tab (Work Item 31).
 */
export function QuickOpen({
  open,
  onOpenChange,
  tabArea,
  tree,
  commands,
}: {
  open: boolean
  onOpenChange: (open: boolean) => void
  tabArea: DockviewApi | null
  tree: TreeFolder | null
  commands: ShellCommand[]
}) {
  const workItems = useWorkItems() ?? []
  // This machine's shortcuts (Work Item 163), read through the hook so the list follows a rebinding.
  const bindings = useCommandBindings()
  const labels = new Map(workItems.map((checked) => [checked.path, workItemLabel(checked)]))
  const treeFiles = [
    ...(tree ? filesIn(tree).filter(file => file.kind !== 'workItem') : []),
    ...workItems.map(({ path }) => ({ path, name: path, kind: 'workItem' as const })),
  ]
  const kinds = new Map(treeFiles.map((file) => [file.path, file.kind]))
  const files: PaletteFile[] = [
    { path: BOARD, relativePath: 'Board', label: 'Board', modifiedAt: 0 },
    { path: CALENDAR, relativePath: 'Calendar', label: 'Calendar', modifiedAt: 0 },
    ...SETTINGS_SECTIONS.map((section) => ({ path: settingsPath(section.id), relativePath: `Settings: ${section.title}`, label: `Settings: ${section.title}`, modifiedAt: 0 })),
    ...treeFiles.map((file) => ({
      path: file.path,
      relativePath: file.path,
      modifiedAt: 0,
      label: file.kind === 'workItem' ? (labels.get(file.path) ?? displayName(file.name)) : displayName(file.name),
    })),
  ]

  const paletteCommands: PaletteCommand[] = commands
    .filter((command) => command.enabled?.() !== false)
    .map(({ command, run }) => {
      const binding = getCommandBindingIn(command, bindings) ?? undefined
      return {
        id: command,
        label: getCommand(command).label,
        group: 'Commands',
        binding,
        shortcut: binding ? formatShortcut(binding) : undefined,
        globalShortcut: true,
        run,
      }
    })

  function select(path: string, { match, query, toSide }: PaletteSelection) {
    if (!tabArea) return
    if (path === BOARD) {
      openItem(tabArea, newBoardItem(), { toSide })
      return
    }
    if (path === CALENDAR) {
      openItem(tabArea, newCalendarItem(), { toSide })
      return
    }
    if (path.startsWith(SETTINGS)) {
      openSettings(tabArea, path.slice(SETTINGS.length) as SettingsSectionId)
      return
    }
    // A file the tree hasn't caught up with yet is classified by where it sits, as the main process does.
    const kind =
      kinds.get(path) ??
      (path.endsWith('.excalidraw')
        ? 'canvas'
        : path.endsWith('.pdf')
          ? 'pdf'
          : spreadsheetFormat(path)
            ? 'spreadsheet'
            : path.startsWith('work-items/')
              ? 'workItem'
              : 'note')
    const item: FileItem = { kind, path }
    if (match) openAtMatch(tabArea, item, { query, match }, { toSide })
    else openItem(tabArea, item, { toSide })
  }

  function queryActions(query: string): PaletteAction[] {
    const url = webAddressIn(query)
    if (!url || !tabArea) return []
    return [
      {
        id: 'browser.open',
        group: 'Web',
        label: 'Open in Browser Tab',
        detail: url,
        run: ({ toSide }) => openItem(tabArea, newBrowserItem(url), { toSide }),
      },
    ]
  }

  return (
    <GlobalSearchPalette
      open={open}
      onOpenChange={onOpenChange}
      files={files}
      onSelectFile={select}
      searchContents={async (query) => {
        const found = await window.desktop.search.run(query, { maxFiles: CONTENT_FILES, maxMatchesPerFile: CONTENT_MATCHES_PER_FILE })
        return { results: found.files.map(({ path, matches }) => ({ path, matches })), truncated: found.moreFiles }
      }}
      commands={paletteCommands}
      queryActions={queryActions}
    />
  )
}
