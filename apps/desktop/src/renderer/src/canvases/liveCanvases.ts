import type { DrawCall } from '../../../shared/drawCanvas'
import type { DrawResult } from '../../../shared/api'

// The Canvas Tabs of this window that have their scene loaded, by path, so
// Claude's `draw_canvas` can draw in the live scene instead of the file
// (Work Item 113). Kept apart from the editor so the shell can ask without
// loading Excalidraw.

/** A Canvas open in a Tab: draws a call into its live scene. */
export type LiveCanvas = (call: DrawCall) => Promise<DrawResult>

const live = new Map<string, LiveCanvas>()

/** Registers a Tab's Canvas at `path`; returns the call that unregisters it. */
export function registerLiveCanvas(path: string, canvas: LiveCanvas): () => void {
  live.set(path, canvas)
  return () => {
    if (live.get(path) === canvas) live.delete(path)
  }
}

/** The Tab drawing the Canvas at `path`, if one is open with its scene loaded. */
export const liveCanvas = (path: string): LiveCanvas | undefined => live.get(path)
