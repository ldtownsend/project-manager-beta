// The Sidebar's width, dragged from its right edge (Work Item 211).

/** The width a Workspace's Sidebar opens at until its edge is dragged, and goes back to on a double-click: Tailwind's w-64. */
export const DEFAULT_SIDEBAR_WIDTH = 256
export const MIN_SIDEBAR_WIDTH = 160
export const MAX_SIDEBAR_WIDTH = 640
/** How far one arrow-key press on the edge moves it. */
export const SIDEBAR_KEY_STEP = 16

/** A width the Sidebar can take, in whole pixels: the default for a missing or broken value, else held within the minimum and maximum. */
export function clampSidebarWidth(width: unknown): number {
  if (typeof width !== 'number' || !Number.isFinite(width)) return DEFAULT_SIDEBAR_WIDTH
  return Math.round(Math.min(MAX_SIDEBAR_WIDTH, Math.max(MIN_SIDEBAR_WIDTH, width)))
}
