import { darkThemeVariables, init, IronCalc } from '@ironcalc/workbook'
import '@ironcalc/workbook/style.css'
import { useEffect, useMemo, useState, type KeyboardEvent } from 'react'
import type { TextFile } from '../../../shared/api'
import { spreadsheetFormat } from '../../../shared/tree'
import { useColorScheme } from '../colorScheme'
import { isMac } from '../platform'
import { messageOf } from '../tabFile'
import { bytesText } from './bytesText'
import { partsTheAppCantKeep, type UnkeptPart } from './fidelity'
import { useGridClipboard } from './gridClipboard'
import { SpreadsheetFindBar } from './SpreadsheetFindBar'
import { SpreadsheetToolbar, toolbarState } from './SpreadsheetToolbar'
import { engineOf, openCsv, openXlsx, type Arrow, type CsvFormat, type SpreadsheetModel } from './spreadsheetModel'

// Loaded only when the first Spreadsheet opens (see SpreadsheetView): the
// engine's WASM, the grid widget and its styles.

/**
 * A Spreadsheet as its tab reads it: the workbook in the engine, and for a
 * .csv its text and how it was written. An .xlsx has bytes, not text: its
 * `text` is `bytesText` of them, to tell outside changes from the app's own. `unkept`: the parts of an .xlsx a save would lose (none
 * for a .csv); a file with any is never written over (Work Item 81).
 */
export type SpreadsheetFile =
  | { status: 'ok'; text: string; model: SpreadsheetModel; csv?: CsvFormat; unkept: UnkeptPart[] }
  | { status: 'missing' }

type Unreadable = Extract<TextFile, { status: 'unreadable' }>

/**
 * The grid's own `init`: it loads the engine's WASM (the build points the
 * grid's @ironcalc/wasm at the app's @ironcalc/wasm-xlsx, so this is the
 * seam's engine too) and the grid's translations, which it waits on to render.
 */
let engine: Promise<void> | undefined

const isCsv = (path: string) => spreadsheetFormat(path) === 'csv'

/** Where the app is, for TODAY() and NOW(). */
const timeZone = () => Intl.DateTimeFormat().resolvedOptions().timeZone

/** Reads a Spreadsheet from disk into the engine: .xlsx as bytes, .csv as UTF-8 text. */
export async function readSpreadsheet(path: string): Promise<SpreadsheetFile | Unreadable> {
  await (engine ??= init().then(() => undefined))
  const file = await window.desktop.workspace.readBytes(path)
  if (file.status !== 'ok') return file.status === 'missing' ? file : { ...file, raw: '' }
  if (isCsv(path)) return parseSpreadsheet(path, csvText(file.bytes))
  try {
    const model = openXlsx(file.bytes, { timeZone: timeZone() })
    return { status: 'ok', text: bytesText(file.bytes), model, unkept: await partsTheAppCantKeep(file.bytes) }
  } catch (error) {
    return { status: 'unreadable', error: `It isn't an .xlsx workbook the app can open: ${messageOf(error)}.`, raw: '' }
  }
}

/**
 * A .csv's text, keeping its byte order mark so it is written back with one
 * (`readText` drops it, as notes want). Anything but UTF-8 is unreadable.
 */
function csvText(bytes: Uint8Array): TextFile {
  try {
    return { status: 'ok', text: new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(bytes) }
  } catch {
    return { status: 'unreadable', error: 'The file is not valid UTF-8 text.', raw: new TextDecoder().decode(bytes) }
  }
}

/** A Spreadsheet from its text: a .csv's workbook. An .xlsx is never read as text. */
export function parseSpreadsheet(path: string, file: TextFile): SpreadsheetFile | Unreadable {
  if (file.status !== 'ok') return file
  if (!isCsv(path)) return { status: 'unreadable', error: 'An .xlsx is read as bytes, not text.', raw: '' }
  try {
    const { model, format } = openCsv(file.text, { timeZone: timeZone() })
    return { status: 'ok', text: file.text, model, csv: format, unkept: [] }
  } catch (error) {
    return { status: 'unreadable', error: messageOf(error), raw: file.text }
  }
}

/** The selected cell and what it shows, `D5 13.5`: the grid is a canvas, so this is what a screen reader hears. */
function describeSelection(model: SpreadsheetModel): string {
  const { sheet, ref } = model.selection()
  return `${ref} ${model.cell(sheet, ref).text}`.trim()
}

export interface SpreadsheetGridProps {
  path: string
  model: SpreadsheetModel
  /** False for a file the app can't keep: the grid takes no edits. */
  canEdit: boolean
  /** While its tab is hidden: the grid's cell outline would otherwise show through the tab in front. */
  hidden: boolean
  /** After each key or click in the grid, its menus or its formula bar: the moments the workbook may have been edited. */
  onInput: () => void
  /** Counts ⌘F in the tab: each opens the find bar, or brings the focus back to it. */
  findRequests: number
  /** Writes a sheet to a new .csv and opens it (Work Item 107); an .xlsx's toolbar offers it, a .csv's doesn't. */
  onSaveAsCsv?: (sheet: string) => Promise<void>
}

const ARROWS: readonly string[] = ['ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight'] satisfies Arrow[]

/**
 * ⌘⇧ and an arrow on macOS, Ctrl+Shift and an arrow elsewhere: Excel's
 * "extend the selection to the edge of the data", which IronCalc's grid
 * doesn't bind (Work Item 119).
 */
function extendsToEdge(event: KeyboardEvent): event is KeyboardEvent & { key: Arrow } {
  const mod = isMac ? event.metaKey && !event.ctrlKey : event.ctrlKey && !event.metaKey
  return mod && event.shiftKey && !event.altKey && ARROWS.includes(event.key)
}

/** IronCalc's row numbers and column letters, formula bar and sheet tabs, in pixels: what's left of the grid shows cells. */
const GRID_CHROME = { width: 40, height: 110 }

/**
 * IronCalc's grid over a Spreadsheet, following the app's light or dark mode.
 * Cells are edited with the keys Excel uses, which the grid handles itself:
 * typing replaces the cell, Enter, Tab and the arrows keep it and move, Esc
 * drops it and Delete clears. IronCalc's own toolbar is hidden by CSS
 * (styles.css); the app's (SpreadsheetToolbar) stands above the grid while it
 * takes edits, and ⌘F opens a find bar (SpreadsheetFindBar) under it. The
 * app adds ⌘⇧Arrow (Ctrl+Shift+Arrow elsewhere), which the grid lacks. A .csv holds one sheet, so it has no "Add sheet" button.
 */
export function SpreadsheetGrid({ path, model, canEdit, hidden, onInput, findRequests, onSaveAsCsv }: SpreadsheetGridProps) {
  const scheme = useColorScheme()
  // Each grid keeps its theme and menus in its own element, not on <body>, so one closing leaves the others alone.
  const [root, setRoot] = useState<HTMLDivElement | null>(null)
  const shown = useMemo(() => (scheme === 'dark' ? darkText(engineOf(model)) : engineOf(model)), [model, scheme])
  const [selection, setSelection] = useState(() => describeSelection(model))
  // A key or click may have moved the selection: the toolbar shows the selected cell's format.
  const [toolbar, setToolbar] = useState(() => toolbarState(model))
  // The toolbar and Find change the engine behind the grid's back: a new grid draws each change.
  const [draws, setDraws] = useState({ count: 0, focusGrid: false })
  const redraw = (focusGrid: boolean) => setDraws(({ count }) => ({ count: count + 1, focusGrid }))
  const follow = () => {
    setSelection(describeSelection(model))
    setToolbar(toolbarState(model))
    onInput()
  }
  const focusGrid = () => root?.querySelector<HTMLElement>('.ic-workbook-container')?.focus()
  // After a toolbar edit, back to the grid as drawn again, so typing goes on into the cells. Find keeps the focus.
  useEffect(() => {
    if (draws.focusGrid) root?.querySelector<HTMLElement>('.ic-workbook-container')?.focus()
  }, [draws, root])
  // ⌘F opens the find bar; it stays until closed.
  const [finding, setFinding] = useState(false)
  const [findsSeen, setFindsSeen] = useState(findRequests)
  if (findRequests !== findsSeen) {
    setFindsSeen(findRequests)
    setFinding(true)
  }
  // Copy and paste trade with Excel and Numbers; a paste from the context menu lands after the click, so it notes itself.
  useGridClipboard(root, model, canEdit, follow)
  return (
    <div
      data-spreadsheet={path}
      className="flex min-h-0 flex-1 flex-col"
      // A column or row dragged to a new size takes it in the grid's own pointerup on the document, after this one.
      onPointerUp={() => setTimeout(follow)}
      onKeyUp={follow}
      // Before the grid's own keys: it would ignore the combination. Only while the grid has the focus, not a cell editor or the formula bar.
      onKeyDownCapture={(event) => {
        if (!extendsToEdge(event) || event.target !== root?.querySelector('.ic-workbook-container')) return
        event.preventDefault()
        event.stopPropagation()
        model.extendSelectionToEdge(event.key)
        redraw(true)
        follow()
      }}
    >
      {canEdit && (
        <SpreadsheetToolbar
          path={path}
          model={model}
          state={toolbar}
          onEdit={() => {
            redraw(true)
            follow()
          }}
          onSaveAsCsv={onSaveAsCsv}
        />
      )}
      {finding && (
        <SpreadsheetFindBar
          focusKey={findRequests}
          onFind={(text, backwards) => {
            const view = root ? { width: root.clientWidth - GRID_CHROME.width, height: root.clientHeight - GRID_CHROME.height } : undefined
            if (model.find(text, { backwards, view }) === null) return false
            redraw(false)
            follow()
            return true
          }}
          onClose={() => {
            setFinding(false)
            focusGrid()
          }}
        />
      )}
      <div
        ref={setRoot}
        data-hidden={hidden || undefined}
        data-one-sheet={isCsv(path) || undefined}
        className="spreadsheet-grid relative min-h-0 flex-1"
      >
        {/* Remounted on a change of scheme, as it takes its colours once, and after a toolbar edit or a find, which it doesn't see. */}
        {root && (
          <IronCalc
            key={`${scheme} ${draws.count}`}
            rootContainer={root}
            // The grid is typed against @ironcalc/wasm, which the build aliases to @ironcalc/wasm-xlsx.
            model={shown as unknown as Parameters<typeof IronCalc>[0]['model']}
            canEdit={canEdit}
            themeVariables={scheme === 'dark' ? darkThemeVariables : undefined}
          />
        )}
      </div>
      <p role="status" className="sr-only">
        {selection}
      </p>
    </div>
  )
}

type Engine = ReturnType<typeof engineOf>

/**
 * Dark mode: theme colours 0 and 1 (dark text, light background) swap for
 * display only, so "automatic" black text stays readable. Never through
 * `setTheme`, which would go into the undo history and the saved file.
 */
function darkText(engine: Engine): Engine {
  return new Proxy(engine, {
    get(target, key) {
      if (key === 'resolveColor') {
        return (color: Parameters<Engine['resolveColor']>[0]) => {
          if (Array.isArray(color) && (color[0] === 0 || color[0] === 1)) return target.resolveColor([1 - color[0], color[1]] as never)
          return target.resolveColor(color)
        }
      }
      const value: unknown = Reflect.get(target, key, target)
      return typeof value === 'function' ? (value as (...args: unknown[]) => unknown).bind(target) : value
    },
  })
}
