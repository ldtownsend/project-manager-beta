import type { DockviewApi } from 'dockview-react'

/** A group's tab bar: its tabs, the space after them and its actions. */
const TAB_BAR = '.dv-tabs-and-actions-container'

/** Whether a drag event is over a tab bar. A pointer-driven drag targets where it began, so it is hit-tested instead. */
function overTabBar(event: DragEvent | PointerEvent): boolean {
  const element = event instanceof DragEvent ? event.target : document.elementFromPoint(event.clientX, event.clientY)
  return element instanceof Element && element.closest(TAB_BAR) !== null
}

/**
 * A tab dropped on a tab bar only goes among that group's tabs (Work Item 198). Dockview's band
 * along the edges of the whole tab area runs across the top half of the top tab bars, so a drop
 * there split the whole layout; the split targets are the top, bottom, left and right parts of a
 * group's content, as in VS Code.
 */
export function tabBarNeverSplits(api: DockviewApi) {
  return api.onWillShowOverlay((event) => {
    if (event.kind === 'edge' && overTabBar(event.nativeEvent)) event.preventDefault()
  })
}
