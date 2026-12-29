import { useWindowCommands } from '@pm/editor-ui/commands/react'
import type { DockviewApi, DockviewPanelApi, IDockviewPanelProps } from 'dockview-react'
import { lazy, Suspense, useEffect, useRef, useState } from 'react'
import type { TextFile, WriteResult } from '../../../shared/api'
import { BarButton, DeletedBar, OpenInSystemAppButton } from '../FileBars'
import { useOnScreenView } from '../onScreen'
import type { PanelParams } from '../shell/items'
import { keepTab, openItem } from '../shell/tabs'
import { afterRead, fileStatusView, messageOf, useEditorFile, useTabFile, type Snapshot, type Step } from '../tabFile'
import { besidePath, NEW_CSV } from './besideFile'
import { bytesText } from './bytesText'
import type { UnkeptPart } from './fidelity'
import type { SpreadsheetFile } from './SpreadsheetGrid'

// The engine's WASM and the grid are left out of the startup bundle and
// fetched the first time a Spreadsheet opens, once (Work Item 78), as
// Excalidraw is for canvases. Only types are imported from them here.
type Spreadsheets = typeof import('./SpreadsheetGrid')
let spreadsheets: Spreadsheets | undefined
const loadSpreadsheets = async (): Promise<Spreadsheets> => (spreadsheets ??= await import('./SpreadsheetGrid'))
const SpreadsheetGrid = lazy(() => loadSpreadsheets().then((module) => ({ default: module.SpreadsheetGrid })))

/** A number for each workbook read, so the grid starts afresh on a workbook read again from disk. */
const readIds = new WeakMap<object, number>()
let reads = 0
function readId(model: object): number {
  if (!readIds.has(model)) readIds.set(model, ++reads)
  return readIds.get(model)!
}

/** How long after the last edit a Spreadsheet saves, as a canvas does; ⌘S saves at once. */
export const SPREADSHEET_AUTOSAVE_MS = 300

type OkFile = Extract<SpreadsheetFile, { status: 'ok' }>

/**
 * Reads a Spreadsheet into its engine. A file with parts the app can't keep
 * (`unkept`) is never written (Work Item 81); any other is the tab's to save.
 */
async function read(path: string): Promise<Step<SpreadsheetFile>> {
  const file = await (await loadSpreadsheets()).readSpreadsheet(path)
  if (file.status === 'unreadable') return { writable: false, next: () => ({ status: 'unreadable', error: file.error, raw: file.raw }) }
  return { writable: file.status === 'missing' || file.unkept.length === 0, next: (current) => afterRead(current, file) }
}

/**
 * A Spreadsheet's tab (an .xlsx or .csv): IronCalc's grid over the file,
 * formulas computed and sheets switched at the bottom, its cells edited as in
 * Excel and saved as they change. A file that isn't a workbook shows Can't
 * read; one with parts the app can't keep opens read-only; a deleted one keeps
 * its tab with the Deleted on disk bar. An outside change reloads a tab
 * without unsaved edits; one with them shows the Changed on disk banner
 * (Work Item 80), as a canvas does: a workbook can't be merged.
 */
export function SpreadsheetView({ params, api, containerApi }: IDockviewPanelProps<PanelParams>) {
  const path = params.item?.kind === 'spreadsheet' ? params.item.path : undefined
  const { state, step, canWrite } = useTabFile<SpreadsheetFile>({
    path,
    tabId: api.id,
    read,
    // Only ever shown after a read, which loads the module.
    parse: (file: TextFile) => spreadsheets!.parseSpreadsheet(path!, file),
    followsMoves: false,
  })

  const [visible, setVisible] = useState(api.isVisible)
  useEffect(() => {
    const listener = api.onDidVisibilityChange((event) => setVisible(event.isVisible))
    return () => listener.dispose()
  }, [api])

  // The workbook on screen: the one the editor opened with, until it reloads from disk. A deleted file keeps it, with its edits, for Save again.
  const [reloaded, setReloaded] = useState<{ path: string; editorKey: number; file: OkFile }>()
  // Saves what's pending when the tab closes.
  const flush = useRef<() => Promise<void>>(async () => {})
  useEffect(() => () => void flush.current(), [])

  if (!path) return null
  const status = fileStatusView(path, state, () => api.close())
  if (status !== undefined || state.status !== 'open') return status
  const { editorKey } = state
  const file = reloaded?.path === path && reloaded.editorKey === editorKey ? reloaded.file : state.initial
  const readOnly = file.unkept.length > 0
  return (
    <div className="flex h-full flex-col">
      {readOnly && state.disk.status === 'missing' && <DeletedBar path={path} onClose={() => api.close()} />}
      {readOnly && (
        <FidelityBar
          path={path}
          unkept={file.unkept}
          onSaveCopy={async () => openItem(containerApi, { kind: 'spreadsheet', path: await writeBeside(path, file.model.toXlsx(), { suffix: ' copy' }) })}
        />
      )}
      <SpreadsheetEditor
        key={`${path} ${editorKey}`}
        path={path}
        file={file}
        disk={state.disk}
        readOnly={readOnly}
        hidden={!visible}
        panel={api}
        shell={containerApi}
        canWrite={canWrite}
        flush={flush}
        onReload={(disk) => setReloaded({ path, editorKey, file: disk })}
        onDiskChanged={(changed) => {
          // Save again keeps the workbook on screen: the same model, so the grid stays.
          const now: SpreadsheetFile | undefined = changed.status === 'ok' ? { ...file, text: changed.text } : changed.status === 'missing' ? changed : undefined
          if (now) step({ writable: true, next: (current) => afterRead(current, now) })
        }}
      />
    </div>
  )
}

interface SpreadsheetEditorProps {
  path: string
  /** The workbook on screen and the file it was read from. */
  file: OkFile
  /** Shows the workbook as read from disk now, in place of `file`: an outside change to a tab with no unsaved edits, or Reload from disk. */
  onReload: (disk: OkFile) => void
  /** The file as last read from disk. */
  disk: SpreadsheetFile
  readOnly: boolean
  hidden: boolean
  panel: DockviewPanelApi
  shell: DockviewApi
  canWrite: () => boolean
  /** Set to save what's pending, for when the tab closes. */
  flush: { current: () => Promise<void> }
  /** A save found the file gone, or Save again brought it back. */
  onDiskChanged: (file: TextFile) => void
}

/**
 * The grid over one workbook as read, and saving it: 300 ms after the last
 * edit, at once on ⌘S, and before a Chat message. A .csv is written back as
 * text the way it was written, an .xlsx as bytes. The first edit keeps a
 * Preview tab. A workbook reloaded from disk takes the place of the one on
 * screen, its edits and history gone.
 */
function SpreadsheetEditor({ path, file, onReload, disk, readOnly, hidden, panel, shell, canWrite, flush, onDiskChanged }: SpreadsheetEditorProps) {
  /** The workbook on screen, at once after a reload, for a save that follows it. */
  const shown = useRef(file)
  shown.current = file
  /** Edits seen so far, and how many of them are on disk. */
  const edits = useRef(0)
  const savedEdits = useRef(0)
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null)

  /** Counts an edit made since last asked; true if there was one. */
  const noteEdits = () => shown.current.model.takeEdits() && ++edits.current > 0

  const { writing, save, bars } = useEditorFile<SpreadsheetFile, string | Uint8Array>({
    path,
    disk,
    initialText: file.text,
    ready: true,
    canWrite: () => !readOnly && canWrite(),
    snapshot: (): Snapshot<string | Uint8Array> => {
      noteEdits()
      const version = edits.current
      const { model, csv } = shown.current
      return {
        unchanged: version === savedEdits.current,
        content: () => (csv ? model.toCsv(csv) : model.toXlsx()),
        saved: () => {
          savedEdits.current = version
        },
      }
    },
    editing: () => ({ dirty: noteEdits() || edits.current !== savedEdits.current }),
    // A workbook can't be merged: the one read from disk replaces it, with nothing unsaved.
    show: (_text, reloaded) => {
      shown.current = reloaded
      edits.current = 0
      savedEdits.current = 0
      onReload(reloaded)
    },
    write: (content, options) =>
      typeof content === 'string'
        ? window.desktop.workspace.writeFile(path, content, options)
        : (window.desktop.workspace.writeBytes(path, content, options) as Promise<WriteResult>),
    // An .xlsx's text, as the tab reads it, is its bytes one character each: an own write reads back the same.
    diskText: (content) => (typeof content === 'string' ? content : bytesText(content)),
    cancelAutosave: () => {
      if (timer.current) clearTimeout(timer.current)
      timer.current = null
    },
    // A file that gained a part the app can't keep is never written over (Work Item 81): the edits go with Reload.
    cantKeepMine: (disk) => (disk.unkept.length > 0 ? "now has parts the app can't keep" : null),
    onDiskChanged,
    close: () => panel.close(),
  })

  /** After a key or click in the grid: an edit keeps a Preview tab and saves a moment later. */
  function onInput() {
    if (readOnly || !noteEdits()) return
    const own = shell.getPanel(panel.id)
    if (own) keepTab(own)
    if (timer.current) clearTimeout(timer.current)
    timer.current = setTimeout(() => {
      timer.current = null
      void save()
    }, SPREADSHEET_AUTOSAVE_MS)
  }

  // The tab closing saves what's pending (SpreadsheetView calls `flush`).
  useEffect(() => {
    flush.current = () => save()
  })
  useEffect(
    () => () => {
      if (timer.current) clearTimeout(timer.current)
    },
    [],
  )

  // A Chat message saves the Spreadsheet first, so Claude reads what's on screen, and carries the selected cells.
  useOnScreenView(panel.id, {
    flush: () => (readOnly ? writing.current : save()),
    spreadsheet: () => {
      const { model } = shown.current
      const { sheet, range } = model.selection()
      return { sheet, selection: range, cells: model.selectionCsv() }
    },
  })

  /** Save as .csv (Work Item 107): the sheet on screen, as it shows, to a new .csv beside the .xlsx, opened in its own tab. */
  const saveAsCsv = async (sheet: string) => {
    const csv = new TextEncoder().encode(shown.current.model.sheetCsv(sheet, NEW_CSV))
    openItem(shell, { kind: 'spreadsheet', path: await writeBeside(path, csv, { extension: '.csv' }) })
  }

  // ⌘F opens the grid's find bar, read-only or not.
  const [findRequests, setFindRequests] = useState(0)

  useWindowCommands(
    [
      { command: 'app.save', enabled: () => panel.isActive, run: () => void save() },
      { command: 'app.find', enabled: () => panel.isActive, run: () => setFindRequests((requests) => requests + 1) },
    ],
    { scope: 'editor' },
  )

  return (
    <>
      {!readOnly && bars}
      <Suspense fallback={<p className="text-muted-foreground p-4">Loading spreadsheet…</p>}>
        <SpreadsheetGrid
          key={readId(file.model)}
          path={path}
          model={file.model}
          canEdit={!readOnly}
          hidden={hidden}
          onInput={onInput}
          findRequests={findRequests}
          onSaveAsCsv={file.csv ? undefined : saveAsCsv}
        />
      </Suspense>
    </>
  )
}

/** Writes bytes to a new file beside a Spreadsheet, numbered past any file already there and never over one; resolves its path. */
export async function writeBeside(path: string, bytes: Uint8Array, name: { suffix?: string; extension?: string }): Promise<string> {
  for (let n = 1; ; n++) {
    const beside = besidePath(path, n, name)
    if ((await window.desktop.workspace.writeBytes(beside, bytes, { newFile: true })) === 'written') return beside
  }
}

const capitalized = (text: string) => text.charAt(0).toUpperCase() + text.slice(1)

/**
 * The fidelity guard's bar (Work Item 81): the file has parts a save would
 * lose, so it opens read-only. It goes to the system's spreadsheet app to be
 * edited, or is saved as a copy with what the app keeps.
 */
function FidelityBar({ path, unkept, onSaveCopy }: { path: string; unkept: UnkeptPart[]; onSaveCopy: () => Promise<void> }) {
  const [error, setError] = useState<string>()
  const saveCopy = () => {
    setError(undefined)
    onSaveCopy().catch((reason: unknown) => setError(`Couldn't save a copy: ${messageOf(reason)}`))
  }
  return (
    <div role="alert" className="bg-muted flex items-center gap-3 border-b px-4 py-1">
      <span>
        <strong>This file has parts the app can't keep.</strong> Open in Excel, or Save a copy.{' '}
        <span className="text-muted-foreground">({capitalized(unkept.join(', '))})</span>
        {error && <span className="text-destructive"> {error}</span>}
      </span>
      <span className="ml-auto flex shrink-0 gap-2">
        <OpenInSystemAppButton path={path} />
        <BarButton onClick={saveCopy}>Save a copy</BarButton>
      </span>
    </div>
  )
}
