import type { DockviewPanelApi } from 'dockview-react'
import { useEffect, useRef } from 'react'

/** How many frames to keep trying before giving up on focusing the tab's text box. */
const FRAMES = 10

/**
 * Puts focus in a tab's text box whenever the tab is the active one: when it opens, and each time
 * it is picked again (Work Item 184). `target` names the element, or nothing when it isn't ready.
 *
 * Not at once: dockview settles focus on the tab or panel itself as a tab opens or is picked. A
 * click on a tab focuses the tab header, and dockview activates the tab a frame after the
 * pointerdown, so a focus tried in the first frame after a picked tab becomes active doesn't take.
 * So the focus is tried a frame later, and again each frame until it holds, for up to FRAMES frames
 * or until the tab stops being active. Only while active: focusing after ⌘1 has moved to another group would pull
 * this tab back. The latest `target` is the one read, and a re-render doesn't focus again.
 */
export function useFocusWhenActive(api: DockviewPanelApi, target: () => HTMLElement | null | undefined): void {
  const latest = useRef(target)
  latest.current = target
  useEffect(() => {
    let frame = 0
    const attempt = (left: number) => {
      frame = requestAnimationFrame(() => {
        if (!api.isActive) return
        const element = latest.current()
        element?.focus()
        if (document.activeElement !== element && left > 1) attempt(left - 1)
      })
    }
    const later = () => {
      cancelAnimationFrame(frame)
      attempt(FRAMES)
    }
    const activation = api.onDidActiveChange((event) => {
      if (event.isActive) later()
      else cancelAnimationFrame(frame)
    })
    if (api.isActive) later()
    return () => {
      cancelAnimationFrame(frame)
      activation.dispose()
    }
  }, [api])
}
