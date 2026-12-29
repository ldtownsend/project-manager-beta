import { useWindowCommands } from '@pm/editor-ui/commands/react'
import type { DockviewApi } from 'dockview-react'
import { useEffect } from 'react'
import type { ShellCommand } from '../shell/useShellCommands'
import type { ReadAloudState } from './controller'
import { escapeStopsRead, followMediaSession, readInProgress, type EscapePress } from './keys'
import { readAloud } from './readAloud'

/**
 * What Escape closes before it would stop a read: dialogs and the ⌘P palette,
 * menus and lists, the editor's command menus (cmdk), its find bar and link
 * popover, and its selection toolbar while that shows.
 */
const POPUPS = '[role="dialog"], [aria-modal="true"], [role="menu"], [role="listbox"], [cmdk-root], [data-find-bar], [data-link-popover], [role="toolbar"][data-open]'
const FIELDS = 'input, textarea, select'

/** Reads an Escape press off the page: `tabElement` is the content of the Tab being read, if it is in this window's tab area. */
function escapePress(event: KeyboardEvent, state: ReadAloudState, tabElement: HTMLElement | null | undefined): EscapePress {
  const target = event.target instanceof Element ? event.target : null
  return {
    state,
    inPlayingTab: !!target && !!tabElement && tabElement.contains(target),
    inField: !!target?.closest(FIELDS),
    // A palette that has closed can stay in the page, hidden; only what shows counts.
    popupOpen: [...document.querySelectorAll(POPUPS)].some((popup) => popup.checkVisibility({ visibilityProperty: true })),
  }
}

/**
 * Read aloud's playback commands (Work Item 151): on to the next sentence and
 * back, each on only while a read is under way, so the rest of the time their
 * keys are the editor's or the page's. ⌘P lists them too, while they are on.
 */
export const readAloudKeyCommands: ShellCommand[] = [
  { command: 'app.read-aloud-next', enabled: () => readInProgress(readAloud.getState()), run: () => readAloud.next() },
  { command: 'app.read-aloud-previous', enabled: () => readInProgress(readAloud.getState()), run: () => readAloud.previous() },
]

/**
 * The keys that work while something is read aloud (Work Item 151): the two
 * skip commands, Escape, and the OS media controls. All are taken before the
 * editor sees them, since it has the keyboard during a read. Escape is taken
 * only when nothing that Escape closes is showing (`escapeStopsRead`), so a
 * find bar, a link popover, a menu or the palette still gets it.
 */
export function useReadAloudKeys(tabArea: DockviewApi | null) {
  useWindowCommands(readAloudKeyCommands, { scope: 'app', capture: true })
  useEffect(() => {
    function onKeyDown(event: KeyboardEvent) {
      if (event.key !== 'Escape' || event.isComposing) return
      const state = readAloud.getState()
      const tabElement = state.status === 'idle' ? null : tabArea?.getPanel(state.tabId)?.view.content.element
      if (!escapeStopsRead(escapePress(event, state, tabElement))) return
      event.preventDefault()
      readAloud.stop()
    }
    // Its own listener, not a window command: those stand down once a key is marked as handled, which Escape often is for nothing.
    window.addEventListener('keydown', onKeyDown, true)
    return () => window.removeEventListener('keydown', onKeyDown, true)
  }, [tabArea])
  useEffect(() => {
    if (!('mediaSession' in navigator)) return
    return followMediaSession<MediaMetadata>(readAloud, navigator.mediaSession, (title) => new MediaMetadata({ title, artist: 'Read aloud', album: 'Project Manager' }))
  }, [])
}
