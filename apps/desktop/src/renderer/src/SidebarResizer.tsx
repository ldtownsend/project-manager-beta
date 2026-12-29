import { useRef, type RefObject } from 'react'
import { DEFAULT_SIDEBAR_WIDTH, MAX_SIDEBAR_WIDTH, MIN_SIDEBAR_WIDTH, SIDEBAR_KEY_STEP, clampSidebarWidth } from './sidebarWidth'

/**
 * The Sidebar's right edge, dragged to resize it (Work Item 211). While dragging it sets the
 * Sidebar's width on the element itself, so the Sidebar's trees don't re-render on every move,
 * and hands the width over once, on release. A double-click goes back to the default width;
 * with the edge focused, the arrow keys move it.
 */
export function SidebarResizer({
  sidebar,
  width,
  onResize,
}: {
  sidebar: RefObject<HTMLElement | null>
  width: number
  onResize: (width: number) => void
}) {
  const drag = useRef<{ startX: number; startWidth: number; width: number } | null>(null)

  return (
    <div
      role="separator"
      aria-orientation="vertical"
      aria-label="Resize Sidebar"
      aria-valuemin={MIN_SIDEBAR_WIDTH}
      aria-valuemax={MAX_SIDEBAR_WIDTH}
      aria-valuenow={width}
      tabIndex={0}
      className="hover:bg-primary/40 focus-visible:bg-primary/40 active:bg-primary/40 absolute inset-y-0 -right-0.5 z-10 w-1 cursor-col-resize outline-none"
      onPointerDown={(event) => {
        if (event.button !== 0) return
        event.preventDefault()
        event.currentTarget.setPointerCapture(event.pointerId)
        drag.current = { startX: event.clientX, startWidth: width, width }
        document.body.classList.add('pm-resizing-sidebar')
      }}
      onPointerMove={(event) => {
        const now = drag.current
        if (!now) return
        now.width = clampSidebarWidth(now.startWidth + event.clientX - now.startX)
        if (sidebar.current) sidebar.current.style.width = `${now.width}px`
      }}
      onPointerUp={(event) => {
        const now = drag.current
        if (!now) return
        drag.current = null
        event.currentTarget.releasePointerCapture(event.pointerId)
        document.body.classList.remove('pm-resizing-sidebar')
        if (now.width !== width) onResize(now.width)
      }}
      onLostPointerCapture={() => {
        // A drag cut short (the window lost the pointer) keeps the width it reached.
        const now = drag.current
        if (!now) return
        drag.current = null
        document.body.classList.remove('pm-resizing-sidebar')
        if (now.width !== width) onResize(now.width)
      }}
      onDoubleClick={() => onResize(DEFAULT_SIDEBAR_WIDTH)}
      onKeyDown={(event) => {
        const step = event.key === 'ArrowLeft' ? -SIDEBAR_KEY_STEP : event.key === 'ArrowRight' ? SIDEBAR_KEY_STEP : 0
        if (step === 0) return
        event.preventDefault()
        onResize(clampSidebarWidth(width + step))
      }}
    />
  )
}
