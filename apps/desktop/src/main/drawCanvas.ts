// `draw_canvas` (Work Items 112, 113) in the main process. Excalidraw's
// `convertToExcalidrawElements` doesn't load in Node and measures text with
// the DOM, so main never converts: it checks the path and the file, asks a
// renderer of the window to check and draw the call (`canvas.draw`, answered by
// `canvases.drawn`), then writes the scene it gets back, unless a Tab of the
// window took the change and saves it itself, and replies with a summary.

import { randomUUID } from 'node:crypto'
import { isAbsolute, relative, sep } from 'node:path'
import type { ApiEvents, DrawResult } from '../shared/api'
import type { DrawCanvasArgs } from '../shared/appPlugin'
import { isReading, parseScene, prepareDrawing, summarizeScene, type DrawCall, type SceneFile } from '../shared/drawCanvas'
import { windowContext, type BackendContext, type WindowContext } from './api/context'
import { checkMermaid } from '../shared/drawMermaid'
import { pathInside } from './fileSystem'

/** How long a window has to convert a drawing before the call fails. */
const DRAW_TIMEOUT_MS = 30_000

interface PendingDraw {
  windowId: number
  resolve: (result: { text: string; inTab?: boolean }) => void
  reject: (error: Error) => void
}

/**
 * The Workspace-relative path (with `/`) of the Canvas a call names. Throws,
 * for Claude, unless it's inside the Workspace and ends in `.excalidraw`.
 */
export function canvasPath(root: string, path: string): string {
  const given = isAbsolute(path) ? relative(root, path) : path
  const inside = relative(root, pathInside(root, given)).split(sep).join('/')
  if (!inside.toLowerCase().endsWith('.excalidraw')) throw new Error(`${path} must end in .excalidraw: draw_canvas draws only Canvases.`)
  return inside
}

/** Serves `draw_canvas` for every window, and takes the windows' answers to `canvas.draw`. */
export function createCanvasDrawing(shared: BackendContext, { timeoutMs = DRAW_TIMEOUT_MS }: { timeoutMs?: number } = {}) {
  const pending = new Map<string, PendingDraw>()

  /** Asks a window to draw a call, resolving to the scene after it and whether a Tab took it. */
  function drawIn(windowId: number, request: Omit<ApiEvents['canvas.draw'], 'requestId'>): Promise<{ text: string; inTab?: boolean }> {
    const requestId = randomUUID()
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        pending.delete(requestId)
        reject(new Error('The window didn’t draw the Canvas in time, so nothing was written. Try again.'))
      }, timeoutMs)
      const settle =
        <T>(then: (value: T) => void) =>
        (value: T) => {
          clearTimeout(timer)
          pending.delete(requestId)
          then(value)
        }
      pending.set(requestId, { windowId, resolve: settle(resolve), reject: settle(reject) })
      shared.options.host.send(windowId, 'canvas.draw', { requestId, ...request })
    })
  }

  /**
   * Claude's `draw_canvas` from one of a window's Terminals or Chats. On a new
   * path it makes the Canvas; on one that exists it adds, replaces by id and
   * removes (Work Item 113); with nothing to draw or remove it only reads. A
   * Canvas that changed opens in a Tab unless `open` is false.
   */
  async function drawCanvas(windowId: number, args: DrawCanvasArgs) {
    const context = windowContext(shared, windowId)
    const root = context.root()
    const path = canvasPath(root, args.path)
    const call = callOf(args)
    const reading = isReading(call)
    const file = await shared.readText(root, path)
    if (file.status === 'unreadable') throw new Error(`${path} isn’t an Excalidraw scene (${file.error}), so draw_canvas left it alone.`)
    if (file.status === 'missing') {
      if (reading) throw new Error(`${path} doesn’t exist. Give elements or mermaid to draw a new Canvas there.`)
      checkOnNewCanvas(call)
    } else {
      sceneOf(path, file.text)
      // The ids a call names are checked by the window: a Tab the Canvas is open
      // in may have elements the file doesn't have yet (Work Item 113).
      if (call.mermaid !== undefined) checkMermaid(call.mermaid)
    }

    const text = file.status === 'ok' ? file.text : undefined
    const drawn = await drawIn(windowId, { path, call, text })
    const scene = sceneOf(path, drawn.text)
    if (!reading && !drawn.inTab) await write(context, path, drawn.text, text === undefined)
    const open = reading ? args.open === true : args.open !== false
    if (open) shared.options.host.send(windowId, 'shell.open', { item: { kind: 'canvas', path }, toSide: false })
    return { path, opened: open, elements: summarizeScene(scene.elements) }
  }

  /** Writes a drawn Canvas: a new file only where nothing is, an existing one only while it's still there. */
  async function write(context: WindowContext, path: string, text: string, isNew: boolean) {
    if (isNew) {
      if ((await shared.writeNewWorkspaceFile(context, path, new TextEncoder().encode(text))) === 'taken') {
        throw new Error(`${path} was made while drawing it, so nothing was written. Call draw_canvas again to draw on it.`)
      }
    } else if ((await shared.writeWorkspaceFile(context, path, text, true)) === 'missing') {
      throw new Error(`${path} was deleted while drawing on it, so nothing was written.`)
    }
  }

  /** A window's answer to `canvas.draw`. An answer from another window than the one asked is ignored. */
  function drawn(windowId: number, requestId: string, result: DrawResult) {
    const request = pending.get(requestId)
    if (!request || request.windowId !== windowId) return
    if ('text' in result) request.resolve(result)
    else request.reject(new Error(`The window couldn’t draw the Canvas: ${result.error}`))
  }

  return { drawCanvas, drawn }
}

/** The call a window draws: elements, or a Mermaid flowchart it lays out as elements (Work Item 114), and ids to remove. */
function callOf({ elements, remove, mermaid }: DrawCanvasArgs): DrawCall {
  if (mermaid === undefined) return { elements: elements ?? [], remove: remove ?? [] }
  if (elements !== undefined && elements.length > 0) {
    throw new Error('Give either mermaid or elements, not both: draw the flowchart, then revise it by id with elements in another call.')
  }
  return { elements: [], remove: remove ?? [], mermaid }
}

/**
 * Checks a call on a path with no Canvas yet before the window draws it. A
 * flowchart's elements exist only once the window lays it out, so for one only
 * its syntax and `remove` are checked here; the window checks the rest.
 */
function checkOnNewCanvas(call: DrawCall) {
  if (call.mermaid === undefined) return void prepareDrawing(call.elements, { remove: call.remove })
  checkMermaid(call.mermaid)
  if (call.remove.length > 0) prepareDrawing([], { remove: call.remove })
}

export type CanvasDrawing = ReturnType<typeof createCanvasDrawing>

/** A Canvas file's scene; throws, for Claude, when it isn't an Excalidraw scene. */
function sceneOf(path: string, text: string): SceneFile {
  try {
    return parseScene(text)
  } catch {
    throw new Error(`${path} isn’t an Excalidraw scene, so draw_canvas left it alone.`)
  }
}
