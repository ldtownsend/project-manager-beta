import type { DockviewApi } from 'dockview-react'

/** How many frames to wait for the new tab's editor to load, or for a closing ⌘P palette to hand focus back. */
const FRAMES = 30

type EditorElement = HTMLElement & { editor?: { view: { focus: () => void } } }

/**
 * Takes the cursor along when another tab becomes active (Work Item 194): it never stays in a tab
 * that isn't the active one, where typing would go to, say, a Terminal still on screen. A note's
 * editor gets it, with its caret where it was; in a tab with nothing to type in, nothing has focus.
 * Tabs that focus themselves, such as those using `useFocusWhenActive`, are left to do so.
 *
 * Only focus inside another tab, or in a dialog that opened the tab (⌘P), moves. A click in the
 * Explorer opens a note and keeps focus in the Explorer, whose keys act on the clicked file.
 * Focus the user moves into another tab while the cursor is on its way, such as onto the next
 * card of a Board with Tab, stays there too: only the focus the change left behind is taken.
 */
export function focusFollowsTab(api: DockviewApi) {
  let frame = 0
  /** Focus was in another tab or a dialog, and the active tab hasn't got it yet. */
  let carrying = false
  /** What had focus when the tab became active: the focus the change left behind. */
  let leftBehind: Element | null = null

  const contentOf = (id: string) => api.getPanel(id)?.view.content.element
  const inAnotherTab = (activeId: string) =>
    api.panels.some((panel) => panel.id !== activeId && contentOf(panel.id)?.contains(document.activeElement))

  function follow(activeId: string, left: number) {
    const content = contentOf(activeId)
    if (!content || content.contains(document.activeElement)) {
      carrying = false
      return
    }
    if (inAnotherTab(activeId)) {
      // Focus put in another tab since the change, rather than left there or handed back by a closing dialog, is the user's.
      if (document.activeElement !== leftBehind && !leftBehind?.closest('[role="dialog"]')) {
        carrying = false
        return
      }
      carrying = true
      ;(document.activeElement as HTMLElement).blur()
    }
    const focused = document.activeElement
    const onPage = !focused || focused === document.body
    // Focus the user has put elsewhere, such as in the Sidebar, stays there. A dialog may still be closing.
    if (!onPage && !focused.closest('[role="dialog"]')) {
      carrying = false
      return
    }
    if (carrying && onPage) {
      // The editor's own focus, not the element's: it puts the caret back and doesn't scroll.
      // It doesn't take while the tab is still hidden; the next frame checks, and tries again.
      content.querySelector<EditorElement>('[data-editor-input]')?.editor?.view.focus()
    }
    if (left > 1) frame = requestAnimationFrame(() => follow(activeId, left - 1))
    else carrying = false
  }

  return api.onDidActivePanelChange(({ panel }) => {
    cancelAnimationFrame(frame)
    if (!panel) {
      carrying = false
      return
    }
    leftBehind = document.activeElement
    // Asked now: a tab hidden by this change loses focus before the next frame.
    // A closing dialog drops focus on the page itself when the tab it came from is hidden.
    if (inAnotherTab(panel.id) || document.activeElement?.closest('[role="dialog"]')) carrying = true
    frame = requestAnimationFrame(() => follow(panel.id, FRAMES))
  })
}
