import { DockviewReact, themeLight, type DockviewApi, type DockviewDidDropEvent, type SerializedDockview } from 'dockview-react'
import { BrowserView } from '../browser/BrowserView'
import { CalendarTab } from '../calendar/CalendarTab'
import { CanvasView } from '../canvases/CanvasView'
import { PdfView } from '../pdf/PdfView'
import { SpreadsheetView } from '../spreadsheets/SpreadsheetView'
import { SettingsTab } from '../settings/SettingsTab'
import { BoardTab } from '../board/BoardTab'
import { ChatPanel } from '../chat/ChatPanel'
import { NoteView } from '../notes/NoteView'
import { openFirstLaunchLayout } from './firstLaunch'
import { focusFollowsTab } from './focusFollowsTab'
import { tabBarNeverSplits } from './tabBarNeverSplits'
import { FileView, NewTabPage } from './panels'
import { TerminalView } from './TerminalView'
import { readDraggedItem, ITEM_DRAG_TYPE } from './items'
import { EmptyTabArea, NewTabButton, Tab } from './Tab'
import { dropItem, PANEL, trackActivation } from './tabs'
import { inErrorBoundary } from '../ErrorBoundary'

// Each tab renders inside its own error boundary: an error in one leaves the rest of the window working (Work Item 128).
const components = Object.fromEntries(
  Object.entries({
    [PANEL.file]: FileView,
    [PANEL.note]: NoteView,
    [PANEL.newTab]: NewTabPage,
    [PANEL.terminal]: TerminalView,
    [PANEL.chat]: ChatPanel,
    [PANEL.canvas]: CanvasView,
    [PANEL.pdf]: PdfView,
    [PANEL.browser]: BrowserView,
    [PANEL.board]: BoardTab,
    [PANEL.calendar]: CalendarTab,
    [PANEL.spreadsheet]: SpreadsheetView,
    [PANEL.settings]: SettingsTab,
  }).map(([name, Panel]) => [name, inErrorBoundary(Panel)]),
)

function restore(api: DockviewApi, saved: unknown) {
  if (!saved) return
  try {
    api.fromJSON(saved as SerializedDockview)
  } catch (error) {
    // A layout from an older dockview, or a damaged one: start empty rather than not at all.
    console.warn('Could not restore the saved layout', error)
    api.clear()
  }
}

/**
 * The tab area: every tab in groups the user splits by dragging, on dockview.
 * With `firstLaunch` (nothing saved for the Workspace yet) it opens with the
 * first-launch layout instead of `savedLayout`.
 */
export function Shell({
  savedLayout,
  firstLaunch = false,
  onReady,
}: {
  savedLayout: unknown
  firstLaunch?: boolean
  onReady: (api: DockviewApi) => void
}) {
  return (
    <DockviewReact
      className="h-full"
      theme={themeLight}
      // Keep hidden tabs mounted, so a Terminal or canvas is never torn down (#15).
      defaultRenderer="always"
      components={components}
      defaultTabComponent={Tab}
      leftHeaderActionsComponent={NewTabButton}
      watermarkComponent={EmptyTabArea}
      disableFloatingGroups
      onReady={({ api }) => {
        // Explorer items arrive by HTML5 drag and drop; accept them anywhere a tab could land.
        api.onUnhandledDragOver((event) => {
          const native = event.nativeEvent
          if ('dataTransfer' in native && native.dataTransfer?.types.includes(ITEM_DRAG_TYPE)) event.accept()
        })
        if (firstLaunch) void openFirstLaunchLayout(api)
        else restore(api, savedLayout)
        trackActivation(api)
        focusFollowsTab(api)
        tabBarNeverSplits(api)
        // End-to-end tests drive moves no gesture makes, such as moving a hidden tab (#40).
        if (navigator.webdriver) (window as { shellForTests?: DockviewApi }).shellForTests = api
        onReady(api)
      }}
      onDidDrop={(event: DockviewDidDropEvent) => {
        const native = event.nativeEvent
        const item = readDraggedItem('dataTransfer' in native ? native.dataTransfer : null)
        if (item) dropItem(event.api, item, event.group, event.position)
      }}
    />
  )
}
