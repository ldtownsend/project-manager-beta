/**
 * A new canvas: an empty scene as Excalidraw itself saves one. Written by
 * hand because Excalidraw only runs in the renderer; the canvas tab rewrites
 * it with `serializeAsJSON` on its first save.
 */
export const EMPTY_CANVAS = `${JSON.stringify(
  { type: 'excalidraw', version: 2, source: 'project-manager', elements: [], appState: { gridSize: 20, viewBackgroundColor: '#ffffff' }, files: {} },
  null,
  2,
)}\n`
