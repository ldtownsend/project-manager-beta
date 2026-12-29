import type { ImportedDataState } from '@excalidraw/excalidraw/data/types'
import type { IDockviewPanelProps } from 'dockview-react'
import { lazy, Suspense } from 'react'
import type { TextFile } from '../../../shared/api'
import { parseScene } from '../../../shared/drawCanvas'
import type { PanelParams } from '../shell/items'
import { fileStatusView, messageOf, useTabFile } from '../tabFile'

// Excalidraw, the largest thing in the renderer, is left out of the startup
// bundle and fetched the first time a canvas opens (#89). Only its types are
// used here, so this module stays small.
const CanvasEditor = lazy(() => import('./CanvasEditor').then((module) => ({ default: module.CanvasEditor })))

/** How long after the last stroke a canvas saves itself (#21). */
export const CANVAS_AUTOSAVE_MS = 300

/** What a canvas file holds, as far as Excalidraw needs it. */
export type Scene = Required<Pick<ImportedDataState, 'elements' | 'appState' | 'files'>>

/** A canvas file as read from disk: its scene and the exact text it came from, or gone. */
export type CanvasFile = { status: 'ok'; text: string; scene: Scene } | { status: 'missing' }

/**
 * Reads a canvas file's text as a scene. An empty file is an empty canvas;
 * anything that isn't an Excalidraw scene is unreadable, so it's never
 * overwritten.
 */
function parseCanvas(file: TextFile): CanvasFile | Extract<TextFile, { status: 'unreadable' }> {
  if (file.status !== 'ok') return file
  try {
    return { status: 'ok', text: file.text, scene: parseScene(file.text) as unknown as Scene }
  } catch (error) {
    return { status: 'unreadable', error: messageOf(error), raw: file.text }
  }
}

/** A canvas's tab: Excalidraw over a `.excalidraw` file, saved by the app and following changes made outside it. */
export function CanvasView({ params, api, containerApi }: IDockviewPanelProps<PanelParams>) {
  const path = params.item?.kind === 'canvas' ? params.item.path : undefined
  const { state, show, canWrite } = useTabFile<CanvasFile>({
    path,
    tabId: api.id,
    read: (path) => window.desktop.workspace.readText(path),
    parse: parseCanvas,
    // The canvas restarts on a new path: its key is the path.
    followsMoves: false,
    onOpen: (path) => void window.desktop.canvases.markOpened(path),
  })

  if (!path) return null
  const status = fileStatusView(path, state, () => api.close())
  if (status !== undefined || state.status !== 'open') return status
  return (
    <Suspense fallback={<p className="text-muted-foreground p-4">Loading canvas…</p>}>
      <CanvasEditor
        key={`${path} ${state.editorKey}`}
        path={path}
        initial={state.initial.scene}
        initialText={state.initial.text}
        disk={state.disk}
        panel={api}
        shell={containerApi}
        canWrite={canWrite}
        onDiskChanged={show}
      />
    </Suspense>
  )
}
