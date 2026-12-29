import './excalidrawAssets'
import { CaptureUpdateAction, Excalidraw, getSceneVersion, restoreElements, serializeAsJSON } from '@excalidraw/excalidraw'
import '@excalidraw/excalidraw/index.css'
import type { ExcalidrawImperativeAPI } from '@excalidraw/excalidraw/types'
import { useWindowCommands } from '@pm/editor-ui/commands/react'
import type { DockviewApi, DockviewPanelApi } from 'dockview-react'
import { useEffect, useRef, useState } from 'react'
import type { TextFile } from '../../../shared/api'
import { useColorScheme } from '../colorScheme'
import { useReveal } from '../search/reveal'
import { useOnScreenView } from '../onScreen'
import { keepTab } from '../shell/tabs'
import { useEditorFile } from '../tabFile'
import { CANVAS_AUTOSAVE_MS, type CanvasFile, type Scene } from './CanvasView'
import { isReading } from '../../../shared/drawCanvas'
import { drawElements } from './drawScene'
import { registerLiveCanvas } from './liveCanvases'

// This module is loaded on the first canvas opened, not at startup: Excalidraw
// is the largest thing in the renderer and most sessions never draw (#89).
// Its fonts come from the app (./excalidrawAssets).

export interface CanvasEditorProps {
  path: string
  initial: Scene
  initialText: string
  /** The file as last read from disk, after an outside change. */
  disk: CanvasFile
  panel: DockviewPanelApi
  shell: DockviewApi
  canWrite: () => boolean
  /** A save found the file gone, or Save again brought it back. */
  onDiskChanged: (file: TextFile) => void
}

/** Excalidraw's own Save, Open and Export are off: the app saves the file (#6). */
const UI_OPTIONS = {
  canvasActions: { saveToActiveFile: false, loadScene: false, export: false as const, saveAsImage: false },
}

/** Excalidraw over a canvas file: autosave, outside changes, search and the app's commands. */
export function CanvasEditor({ path, initial, initialText, disk, panel, shell, canWrite, onDiskChanged }: CanvasEditorProps) {
  const [excalidraw, setExcalidraw] = useState<ExcalidrawImperativeAPI | null>(null)
  // Excalidraw's theme follows the app's, not a toggle of its own; the file never holds it.
  const theme = useColorScheme()
  /** True once Excalidraw has loaded the scene (its first change), so its elements can be found. */
  const [sceneLoaded, setSceneLoaded] = useState(false)
  /** Scene version on disk as far as this tab knows: opened, saved by it, or loaded after an outside change. */
  const [openedVersion] = useState(() => getSceneVersion(restoreElements(initial.elements, null)))
  const savedVersion = useRef(openedVersion)
  /** The scene version the pending autosave was scheduled for. */
  const seenVersion = useRef(openedVersion)
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null)

  const versionOf = (api: ExcalidrawImperativeAPI) => getSceneVersion(api.getSceneElementsIncludingDeleted())

  // An outside change to a clean canvas reloads it; with unsaved edits it
  // always asks, because Excalidraw's reconcile can lose deletions (#21).
  const { writing, save, bars } = useEditorFile({
    path,
    disk,
    initialText,
    ready: excalidraw !== null,
    canWrite,
    snapshot: () => {
      const api = excalidraw
      if (!api) return undefined
      const version = versionOf(api)
      return {
        unchanged: version === savedVersion.current,
        content: () => serializeAsJSON(api.getSceneElementsIncludingDeleted(), api.getAppState(), api.getFiles(), 'local'),
        saved: () => {
          savedVersion.current = version
        },
      }
    },
    editing: () => ({ dirty: timer.current !== null || (excalidraw !== null && versionOf(excalidraw) !== savedVersion.current) }),
    show: (_, file) => showOutside(file),
    write: (text, options) => window.desktop.workspace.writeFile(path, text, options),
    cancelAutosave: () => {
      if (timer.current) clearTimeout(timer.current)
      timer.current = null
    },
    onDiskChanged,
    close: () => panel.close(),
  })

  // Save what's pending when the tab closes.
  const saveRef = useRef(save)
  useEffect(() => {
    saveRef.current = save
  })
  useEffect(
    () => () => {
      if (timer.current) void saveRef.current()
    },
    [],
  )

  function onChange() {
    if (!sceneLoaded) setSceneLoaded(true)
    if (!excalidraw) return
    const version = versionOf(excalidraw)
    if (version === seenVersion.current) return
    seenVersion.current = version
    // A stroke keeps a Preview tab; a scene loaded from disk matches the saved version and doesn't.
    if (version !== savedVersion.current) {
      const own = shell.getPanel(panel.id)
      if (own) keepTab(own)
    }
    if (timer.current) clearTimeout(timer.current)
    timer.current = setTimeout(() => void save(), CANVAS_AUTOSAVE_MS)
  }

  /** Shows the scene on disk as one undoable step. */
  function showOutside(file: Extract<CanvasFile, { status: 'ok' }>) {
    if (!excalidraw) return
    const local = excalidraw.getSceneElementsIncludingDeleted()
    const files = Object.values(file.scene.files ?? {})
    if (files.length > 0) excalidraw.addFiles(files)
    excalidraw.updateScene({
      elements: restoreElements(file.scene.elements, local),
      captureUpdate: CaptureUpdateAction.IMMEDIATELY,
    })
    savedVersion.current = versionOf(excalidraw)
    seenVersion.current = savedVersion.current
  }

  // Claude's `draw_canvas` on this Canvas draws in the live scene, as one
  // step ⌘Z takes back, and autosave writes it: strokes not yet saved stay
  // (Work Item 113).
  useEffect(() => {
    if (!excalidraw || !sceneLoaded) return
    return registerLiveCanvas(path, async (call) => {
      const scene = () => excalidraw.getSceneElementsIncludingDeleted()
      if (!isReading(call)) {
        excalidraw.updateScene({ elements: await drawElements(scene, call), captureUpdate: CaptureUpdateAction.IMMEDIATELY })
      }
      return { text: serializeAsJSON(scene(), excalidraw.getAppState(), excalidraw.getFiles(), 'local'), inTab: true }
    })
  }, [excalidraw, sceneLoaded, path])

  // Excalidraw caches where it sits in the window; a move that changes its
  // position but not its size leaves pointer input offset. Refresh a frame
  // after dockview has laid the tab out (#15).
  useEffect(() => {
    if (!excalidraw) return
    let frame = 0
    const refresh = () => {
      cancelAnimationFrame(frame)
      frame = requestAnimationFrame(() => excalidraw.refresh())
    }
    const listeners = [panel.onDidDimensionsChange(refresh), panel.onDidVisibilityChange(refresh), shell.onDidLayoutChange(refresh)]
    return () => {
      cancelAnimationFrame(frame)
      for (const listener of listeners) listener.dispose()
    }
  }, [excalidraw, panel, shell])

  // dockview hides a tab with visibility: hidden, and Excalidraw's footer
  // buttons set their own visibility, so they would show through the tab in front.
  const [visible, setVisible] = useState(panel.isVisible)
  useEffect(() => {
    const listener = panel.onDidVisibilityChange((event) => setVisible(event.isVisible))
    return () => listener.dispose()
  }, [panel])

  // A Chat message saves the canvas first, so Claude reads what's on screen (#45).
  useOnScreenView(panel.id, { flush: () => (timer.current ? save() : writing.current) })

  // A Search result opened here: scroll to its text element and select it (#48).
  useReveal(panel.id, sceneLoaded && excalidraw !== null, ({ match }) => {
    const element = excalidraw?.getSceneElements().find((e) => e.id === match.elementId)
    if (!excalidraw || !element) return
    excalidraw.updateScene({ appState: { selectedElementIds: { [element.id]: true } } })
    excalidraw.scrollToContent(element, { animate: false })
  })

  // ⌘S saves at once; ⌘F opens Excalidraw's own search, wherever focus is in the tab.
  useWindowCommands(
    [
      { command: 'app.save', enabled: () => panel.isActive, run: () => void save() },
      {
        command: 'app.find',
        enabled: () => panel.isActive && excalidraw !== null,
        run: () => excalidraw?.toggleSidebar({ name: 'default', tab: 'search', force: true }),
      },
    ],
    { scope: 'editor' },
  )

  return (
    <div data-hidden={!visible || undefined} className="canvas-editor flex h-full flex-col">
      {bars}
      <div className="relative min-h-0 flex-1">
        <Excalidraw
          initialData={initial}
          excalidrawAPI={setExcalidraw}
          onChange={onChange}
          UIOptions={UI_OPTIONS}
          theme={theme}
          name={path}
        />
      </div>
    </div>
  )
}
