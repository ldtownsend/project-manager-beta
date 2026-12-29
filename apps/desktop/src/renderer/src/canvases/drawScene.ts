import './excalidrawAssets'
import { convertToExcalidrawElements, exportToCanvas, FONT_FAMILY, restoreElements, serializeAsJSON } from '@excalidraw/excalidraw'
import type { ExcalidrawElementSkeleton } from '@excalidraw/excalidraw/data/transform'
import type { ExcalidrawElement, NonDeleted } from '@excalidraw/excalidraw/element/types'
import type { AppState, BinaryFiles } from '@excalidraw/excalidraw/types'
import { drawnText, drawOnto, isReading, parseScene, prepareDrawing, type CanvasElement, type DrawCall, type DrawElement } from '../../../shared/drawCanvas'

// Claude's `draw_canvas` (Work Items 112, 113), drawn here because Excalidraw
// measures text with the DOM. Loaded on the first drawing, like the Canvas
// tab's editor, so Excalidraw stays out of the startup bundle (#89).

const convert = (skeletons: DrawElement[]) =>
  convertToExcalidrawElements(skeletons as unknown as ExcalidrawElementSkeleton[], { regenerateIds: false }) as unknown as CanvasElement[]

/**
 * Loads the fonts a call's text is drawn in, with its characters. Excalidraw
 * sizes text with whatever font the window has: before its own is loaded,
 * that's a narrower fallback, and the text saved that size is clipped once
 * the Canvas font draws it. Its fonts are only in the window once it loads
 * them for a scene, as an export does, so this exports the text.
 */
async function loadFonts(canvas: readonly ExcalidrawElement[], call: DrawCall): Promise<void> {
  const texts = drawnText(prepareDrawing(call.elements, { canvas: canvas as unknown as CanvasElement[], remove: call.remove }))
  if (texts.length === 0) return
  // Standalone text: converting it measures it, but wraps nothing, so no fallback width is cached for wrapping.
  const elements = convertToExcalidrawElements(
    texts.map(({ text, fontFamily = FONT_FAMILY.Excalifont }) => ({ type: 'text', x: 0, y: 0, text, fontFamily })),
  ) as NonDeleted<ExcalidrawElement>[]
  await exportToCanvas({ elements, files: null, maxWidthOrHeight: 1 })
}

/**
 * Draws a call onto a Canvas's elements (none for a new one), as Excalidraw
 * elements ready for a scene: bindings repaired and new elements ordered on
 * top. It loads the call's fonts first, then draws onto the elements `scene`
 * gives at that point.
 */
export async function drawElements(scene: () => readonly ExcalidrawElement[], call: DrawCall): Promise<ExcalidrawElement[]> {
  await loadFonts(scene(), call)
  const canvas = scene()
  const merged = drawOnto(canvas as unknown as CanvasElement[], call, convert, new Date())
  return restoreElements(merged as unknown as ExcalidrawElement[], canvas, { repairBindings: true })
}

/**
 * Draws a call onto a Canvas file's text (absent for a new Canvas) and
 * serializes the scene as the Canvas tab saves one, keeping the file's
 * settings and images. With nothing to draw it hands the text back as it is.
 */
export async function drawScene(call: DrawCall, text: string | undefined): Promise<string> {
  if (isReading(call) && text !== undefined) return text
  const scene = text === undefined ? { elements: [], appState: { gridSize: 20, viewBackgroundColor: '#ffffff' }, files: {} } : parseScene(text)
  const elements = await drawElements(() => scene.elements as unknown as ExcalidrawElement[], call)
  return serializeAsJSON(elements, scene.appState as Partial<AppState>, scene.files as BinaryFiles, 'local')
}
