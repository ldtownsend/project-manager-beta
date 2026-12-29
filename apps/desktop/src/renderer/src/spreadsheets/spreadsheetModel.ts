import init, { initSync, Model, type Area } from '@ironcalc/wasm-xlsx'
import Papa from 'papaparse'
import type { SheetCells } from '../../../shared/api'
import { parseTsv, toHtmlTable, toTsv } from './tsv'

/**
 * The seam between the app and its spreadsheet engine, IronCalc (ADR 0003).
 * Everything the app asks of a Spreadsheet goes through here, so the engine
 * can be swapped or upgraded in one place.
 */
export interface SpreadsheetModel {
  /** The sheets' names, in tab order. */
  sheets(): string[]
  /** The cell at an A1 reference: what was typed (a formula keeps its `=`) and what the grid shows. */
  cell(sheet: string, ref: string): { input: string; text: string }
  /** Types into a cell, as a person would: a leading `=` makes a formula. Dependent cells recompute. */
  setCell(sheet: string, ref: string, input: string): void
  /** A column's width in pixels, by its letter. */
  columnWidth(sheet: string, column: string): number
  /** How many rows and columns stay in view as the sheet scrolls. */
  frozen(sheet: string): { rows: number; columns: number }
  /** The cell's font weight, slant, fill colour (`#RRGGBB`, or null for none) and number format. */
  style(sheet: string, ref: string): CellFormat
  /** The selected cell, as the grid last set it, and the selected range around it (`B2:D4`, or `B2` for one cell). */
  selection(): { sheet: string; ref: string; range: string }
  /** The workbook as .xlsx bytes, every formula carrying its computed value. */
  toXlsx(): Uint8Array
  /**
   * The first sheet as a .csv written the way `format` says, from A1 to its
   * last row and column with anything in them. A formula is written as typed;
   * any other cell as its value, without Excel's leading `'` for text.
   */
  toCsv(format: CsvFormat): string
  /** Whether the workbook has been edited since the last time this was asked: typing, clearing, undo. Moving the selection isn't an edit. */
  takeEdits(): boolean
  /** Selects a cell or a range (`B2`, `A1:C4`) on a sheet, as a click and drag in the grid would. */
  select(sheet: string, range: string): void
  /** Applies a format to every cell of the selection: bold, italic, a fill (null for none), a number format. */
  format(format: Partial<CellFormat>): void
  /** Sets a column's width in pixels, as dragging its edge in the grid does. */
  setColumnWidth(sheet: string, column: string, width: number): void
  /** Keeps the top `rows` rows in view as the sheet scrolls; 0 unfreezes them. */
  freezeRows(sheet: string, rows: number): void
  /**
   * The selected cells as the grid shows them, for the system clipboard:
   * tab-separated text and an HTML table, which Excel and Numbers paste as
   * cells. A whole column or row is copied only as far as the sheet has cells.
   */
  copySelection(): { tsv: string; html: string }
  /**
   * Pastes tab-separated text, as Excel and Numbers copy it, from the
   * selection's top-left cell, typing each field as a person would. The
   * selection becomes the pasted block. One edit, undone in one step.
   * The grid pastes the same way, given `gridPasteText` (it redraws itself).
   */
  paste(text: string): void
  /**
   * Orders the selection's rows by one of its columns (a letter), as Excel
   * does: numbers, then text (case ignored), then FALSE and TRUE, then errors;
   * empty cells last either way. A `header` row stays on top. Each row's
   * formulas follow it as if copied; nothing outside the selection moves. One step to undo.
   */
  sort(column: string, options: SortOptions): void
  /**
   * Selects the next cell on the selected sheet, row by row after the
   * selected one and round again, that shows `text` (case ignored); null if
   * none does. Given the grid's size in pixels, it scrolls the cell into view.
   */
  find(text: string, options: FindOptions): string | null
  /**
   * Extends the selection to the edge of the data region, as Excel's
   * Ctrl+Shift+Arrow does (Work Item 119). The selected cell stays put; the
   * selection's far edge jumps the way Ctrl+Arrow would from there, in the
   * selected cell's row or column: to the last cell of a block, or past the
   * gap to the next block, or to the sheet's edge when nothing follows. The
   * grid scrolls to keep the far edge in view.
   */
  extendSelectionToEdge(arrow: Arrow): void
  /** What Sort can sort the selection by: its sheet, its columns' letters, how many rows it spans, and the selected cell's column. */
  selectedColumns(): { sheet: string; columns: string[]; rows: number; column: string }
  /**
   * What a Chat message tells Claude about the cells on screen (Work Item 87):
   * the selected cells, or with one cell selected the selected sheet from A1 to
   * its last cell, as CSV. A formula is written as typed, any other cell as the
   * grid shows it. Cut short at 200 rows, 50 columns or 20 kB.
   */
  selectionCsv(): SheetCells
  /**
   * A sheet as Save as .csv writes it (Work Item 107): every cell as the grid
   * shows it, a formula as its computed value, from A1 to the sheet's last row
   * and column with anything in them, written the way `format` says.
   */
  sheetCsv(sheet: string, format: CsvFormat): string
  /**
   * What a .csv of the sheet can't hold, said for a person: the workbook's
   * other sheets, and the sheet's formatting (number formats aside: the .csv
   * keeps what they show), column widths and frozen rows. Empty if nothing.
   */
  csvLeavesBehind(sheet: string): string[]
}

/** Which way to look, and the grid's size in pixels, to scroll what's found into view. */
/** An arrow key, by its `KeyboardEvent.key`: the direction the grid's keys move in. */
export type Arrow = 'ArrowUp' | 'ArrowDown' | 'ArrowLeft' | 'ArrowRight'

export interface FindOptions {
  backwards: boolean
  view?: { width: number; height: number }
}

/** How the selection is sorted: largest first, and whether its first row is a header that stays put. */
export interface SortOptions {
  descending: boolean
  header: boolean
}

/** The number formats the toolbar offers (Work Item 83): General, 0, 0.00, percent and date. */
export const NUMBER_FORMATS = ['general', '0', '0.00', '0%', 'yyyy-mm-dd'] as const

/** How a cell is formatted: what the app's toolbar sets. `numberFormat` is Excel's format code (`0.00`, `general`). */
export interface CellFormat {
  bold: boolean
  italic: boolean
  fill: string | null
  numberFormat: string
}

/**
 * Loads the engine's WASM once. The renderer fetches it next to the module;
 * Node (the tests) passes the `.wasm` bytes, since it has no URL to fetch.
 */
export async function loadEngine(wasm?: Uint8Array): Promise<void> {
  if (wasm) initSync({ module: wasm })
  else await init()
}

/** Where a Spreadsheet is opened: its IANA time zone (`Europe/London`) sets what TODAY() and NOW() are. UTC by default. */
export interface OpenOptions {
  timeZone?: string
}

/** Opens a workbook from .xlsx bytes, with every formula computed. */
export function openXlsx(bytes: Uint8Array, { timeZone = 'UTC' }: OpenOptions = {}): SpreadsheetModel {
  const engine = Model.fromXlsx(bytes, 'Workbook', 'en', timeZone, 'en')
  engine.evaluate()
  return wrap(engine)
}

/** How a .csv was written, so it is written back the same way. */
export interface CsvFormat {
  /** It starts with a UTF-8 byte order mark. */
  bom: boolean
  delimiter: string
  newline: '\n' | '\r\n' | '\r'
  /** Its last row ends with a newline. */
  finalNewline: boolean
}

/** Opens a .csv's text as a one-sheet workbook, with every formula computed, and how the file was written. */
export function openCsv(file: string, { timeZone = 'UTC' }: OpenOptions = {}): { model: SpreadsheetModel; format: CsvFormat } {
  const bom = file.startsWith('\uFEFF')
  const text = bom ? file.slice(1) : file
  // Papa guesses the delimiter wrong when blank lines (a final newline among them) end the file, so it guesses without them.
  const delimiter = Papa.parse<string[]>(text, { skipEmptyLines: true, preview: 100 }).meta.delimiter || ','
  const parsed = Papa.parse<string[]>(text, { delimiter })
  const newline = text === '' ? '\n' : (parsed.meta.linebreak as CsvFormat['newline'])
  const finalNewline = text.endsWith(newline)
  const rows = finalNewline ? parsed.data.slice(0, -1) : parsed.data
  const engine = new Model('Workbook', 'en', timeZone, 'en')
  rows.forEach((fields, row) => fields.forEach((field, column) => field !== '' && typeCsvField(engine, row + 1, column + 1, field)))
  engine.evaluate()
  const model = wrap(engine)
  engines.set(model, oneSheet(engine))
  return { model, format: { bom, delimiter, newline, finalNewline } }
}

/**
 * A .csv's engine as the grid gets it: a .csv holds one sheet, so the grid's
 * Add sheet and its sheet menu's Duplicate do nothing, rather than add a
 * sheet that would never be saved.
 */
function oneSheet(engine: Model): Model {
  return new Proxy(engine, {
    get(target, key) {
      if (key === 'newSheet' || key === 'duplicateSheet') return () => {}
      const value: unknown = Reflect.get(target, key, target)
      return typeof value === 'function' ? (value as (...args: unknown[]) => unknown).bind(target) : value
    },
  })
}

/**
 * Types a .csv field into its cell. Nothing is guessed (research, "CSV rules
 * for v1"): a formula is a formula, and a field the engine would change, such
 * as `007`, `1.50`, `25%` or a 19-digit ID, is typed as text behind Excel's
 * `'`, so it shows (and saves) as the file had it. A plain number stays a number.
 */
function typeCsvField(engine: Model, row: number, column: number, field: string) {
  engine.setUserInput(0, row, column, field)
  if (field.startsWith('=')) return
  if (engine.getCellContent(0, row, column) !== field || engine.getFormattedCellValue(0, row, column) !== field) {
    engine.setUserInput(0, row, column, `'${field}`)
  }
}

/**
 * Clipboard text from Excel or Numbers as the grid's paste should read it, or
 * null when there is nothing to paste. The engine reads quotes more strictly
 * than those apps write them (`12" pipe` would lose its quote), so the block
 * is parsed here and handed over with every field quoted.
 */
export function gridPasteText(text: string): string | null {
  const rows = parseTsv(text)
  if (rows.length === 0) return null
  return rows.map((row) => row.map((field) => `"${field.replaceAll('"', '""')}"`).join('\t')).join('\n')
}

/** Each model's engine, for the grid widget, which takes the engine itself. */
const engines = new WeakMap<SpreadsheetModel, Model>()

/** The engine under a model, for the grid widget only: everything else goes through the model. */
export function engineOf(model: SpreadsheetModel): Model {
  return engines.get(model)!
}

function wrap(engine: Model): SpreadsheetModel {
  // What opening it typed in isn't an edit.
  engine.flushSendQueue()
  const model: SpreadsheetModel = {
    sheets() {
      return engine.getWorksheetsProperties().map((properties) => properties.name)
    },
    cell(sheet, ref) {
      const [row, column] = parseRef(ref)
      const index = sheetIndex(engine, sheet)
      return { input: engine.getCellContent(index, row, column), text: engine.getFormattedCellValue(index, row, column) }
    },
    setCell(sheet, ref, input) {
      const [row, column] = parseRef(ref)
      engine.setUserInput(sheetIndex(engine, sheet), row, column, input)
    },
    columnWidth(sheet, column) {
      return engine.getColumnWidth(sheetIndex(engine, sheet), columnIndex(column))
    },
    frozen(sheet) {
      const index = sheetIndex(engine, sheet)
      return { rows: engine.getFrozenRowsCount(index), columns: engine.getFrozenColumnsCount(index) }
    },
    style(sheet, ref) {
      const [row, column] = parseRef(ref)
      const { style } = engine.getCellStyle(sheetIndex(engine, sheet), row, column)
      return {
        bold: style.font.b ?? false,
        italic: style.font.i ?? false,
        fill: style.fill.color == null ? null : engine.resolveColor(style.fill.color),
        numberFormat: style.num_fmt,
      }
    },
    selection() {
      const { sheet, row, column } = engine.getSelectedView()
      return { sheet: engine.getWorksheetsProperties()[sheet]!.name, ref: `${columnName(column)}${row}`, range: areaName(selectedArea(engine)) }
    },
    toXlsx() {
      return engine.toXlsx()
    },
    toCsv(format) {
      return csvText(
        usedRange(engine).map((row) => row.map((input) => (input.startsWith("'") ? input.slice(1) : input))),
        format,
      )
    },
    takeEdits() {
      // The engine queues each change for collaborators; an empty queue is one byte.
      return engine.flushSendQueue().length > 1
    },
    select(sheet, range) {
      const [from, to = from] = range.split(':') as [string, string?]
      const [startRow, startColumn] = parseRef(from)
      const [endRow, endColumn] = parseRef(to!)
      engine.setSelectedSheet(sheetIndex(engine, sheet))
      engine.setSelectedCell(startRow, startColumn)
      engine.setSelectedRange(startRow, startColumn, endRow, endColumn)
    },
    format(format) {
      const area = selectedArea(engine)
      // The engine's style paths, as its own toolbar sets them; an empty colour is no fill.
      if (format.bold !== undefined) engine.updateRangeStyle(area, 'font.b', `${format.bold}`)
      if (format.italic !== undefined) engine.updateRangeStyle(area, 'font.i', `${format.italic}`)
      if (format.fill !== undefined) engine.updateRangeStyle(area, 'fill.color', format.fill ?? '')
      if (format.numberFormat !== undefined) engine.updateRangeStyle(area, 'num_fmt', format.numberFormat)
    },
    setColumnWidth(sheet, column, width) {
      const index = columnIndex(column)
      engine.setColumnsWidth(sheetIndex(engine, sheet), index, index, width)
    },
    freezeRows(sheet, rows) {
      engine.setFrozenRowsCount(sheetIndex(engine, sheet), rows)
    },
    copySelection() {
      // The engine's clipboard trims a whole column or row to the sheet's extent.
      const [top, left, bottom, right] = engine.copyToClipboard().range
      const { sheet } = engine.getSelectedView()
      const rows = Array.from({ length: bottom - top + 1 }, (_, row) =>
        Array.from({ length: right - left + 1 }, (_, column) => engine.getFormattedCellValue(sheet, top + row, left + column)),
      )
      return { tsv: toTsv(rows), html: toHtmlTable(rows) }
    },
    paste(text) {
      const quoted = gridPasteText(text)
      if (quoted === null) return
      // As the grid's own paste does: the selection is the area.
      engine.pasteCsvText(selectedArea(engine), quoted)
    },
    sort(column, options) {
      sortSelection(engine, columnIndex(column), options)
    },
    find(text, options) {
      return findText(engine, text, options)
    },
    extendSelectionToEdge(arrow) {
      extendToEdge(engine, arrow)
    },
    selectedColumns() {
      const area = selectedArea(engine)
      return {
        sheet: engine.getWorksheetsProperties()[area.sheet]!.name,
        columns: Array.from({ length: area.width }, (_, index) => columnName(area.column + index)),
        rows: area.height,
        column: columnName(engine.getSelectedView().column),
      }
    },
    selectionCsv() {
      const selected = selectedArea(engine)
      const { sheet } = selected
      const [lastRow, lastColumn] = usedExtent(engine, sheet)
      // One cell selected is just where the cursor is: Claude gets the whole sheet.
      const whole = selected.width === 1 && selected.height === 1
      const [r1, c1] = whole ? [1, 1] : [selected.row, selected.column]
      const [bottom, right] = whole
        ? [lastRow, lastColumn]
        : [Math.min(selected.row + selected.height - 1, lastRow), Math.min(selected.column + selected.width - 1, lastColumn)]
      let cut = bottom - r1 + 1 > CHAT_ROWS || right - c1 + 1 > CHAT_COLUMNS
      const r2 = Math.min(bottom, r1 + CHAT_ROWS - 1)
      const c2 = Math.min(right, c1 + CHAT_COLUMNS - 1)
      const shown = (row: number, column: number) => {
        const input = engine.getCellContent(sheet, row, column)
        return input.startsWith('=') ? input : engine.getFormattedCellValue(sheet, row, column)
      }
      const lines: string[] = []
      let bytes = 0
      for (let row = r1; row <= r2; row++) {
        const line = Papa.unparse([Array.from({ length: c2 - c1 + 1 }, (_, i) => shown(row, c1 + i))], { newline: '\n', escapeFormulae: false })
        bytes += new TextEncoder().encode(line).length + 1
        if (bytes > CHAT_BYTES) {
          cut = true
          break
        }
        lines.push(line)
      }
      if (lines.length === 0) return { range: areaName(selected), csv: '', cut }
      return { range: areaName({ sheet, row: r1, column: c1, width: c2 - c1 + 1, height: lines.length }), csv: lines.join('\n'), cut }
    },
    sheetCsv(sheet, format) {
      const index = sheetIndex(engine, sheet)
      return csvText(usedRange(engine, index, (row, column) => engine.getFormattedCellValue(index, row, column)), format)
    },
    csvLeavesBehind(sheet) {
      const index = sheetIndex(engine, sheet)
      const others = model.sheets().filter((name) => name !== sheet)
      const { rows, columns } = model.frozen(sheet)
      const frozen = [rows > 0 && 'rows', columns > 0 && 'columns'].filter(Boolean).join(' and ')
      return [
        others.length > 0 && `the other ${others.length === 1 ? 'sheet' : 'sheets'} (${others.join(', ')})`,
        isFormatted(engine, index) && 'formatting',
        hasColumnWidths(engine, index) && 'column widths',
        frozen !== '' && `frozen ${frozen}`,
      ].filter((loss): loss is string => typeof loss === 'string')
    },
  }
  engines.set(model, engine)
  return model
}

/** The selection as an area: rows and columns from its top left, whichever way it was dragged. */
function selectedArea(engine: Model): Area {
  const { sheet, range } = engine.getSelectedView()
  const [r1, c1, r2, c2] = range
  return { sheet, row: Math.min(r1, r2), column: Math.min(c1, c2), width: Math.abs(c2 - c1) + 1, height: Math.abs(r2 - r1) + 1 }
}

/** Selects an area, its top left the selected cell. */
function selectArea(engine: Model, { sheet, row, column, width, height }: Area) {
  engine.setSelectedSheet(sheet)
  engine.setSelectedCell(row, column)
  engine.setSelectedRange(row, column, row + height - 1, column + width - 1)
}

/** The engine's cell types: what a cell's value is. */
const NUMBER = 1
const TEXT = 2
const BOOLEAN = 4

/** An empty cell's rank among the kinds of value in a sort: after numbers (0), text (1), booleans (2) and errors (3). */
const EMPTY = 4

/** A cell's value as a sort key: its rank among the kinds of value (empty last), then the value. */
type SortKey = { rank: number; value: number | string }

function sortKey(engine: Model, sheet: number, row: number, column: number): SortKey {
  if (engine.getCellContent(sheet, row, column) === '') return { rank: EMPTY, value: 0 }
  const shown = engine.getFormattedCellValue(sheet, row, column)
  const type = engine.getCellType(sheet, row, column)
  // The key column is shown in scientific notation in a throwaway copy, so a number reads back in full.
  if (type === NUMBER) return { rank: 0, value: Number(shown) }
  if (type === TEXT) return { rank: 1, value: shown.toLocaleLowerCase() }
  if (type === BOOLEAN) return { rank: 2, value: shown === 'TRUE' ? 1 : 0 }
  return { rank: 3, value: 0 }
}

function compareKeys(a: SortKey, b: SortKey, descending: boolean): number {
  // Empty cells go last, whichever way.
  if (a.rank === EMPTY || b.rank === EMPTY) return (a.rank === EMPTY ? 1 : 0) - (b.rank === EMPTY ? 1 : 0)
  const order = a.rank !== b.rank ? a.rank - b.rank : typeof a.value === 'number' ? a.value - (b.value as number) : a.value.localeCompare(b.value as string)
  return descending ? -order : order
}

/**
 * Sorts the selection's rows by a column (`SpreadsheetModel.sort`). The rows
 * are moved in a throwaway copy of the workbook, one paste each, so the
 * engine moves each row's formulas as a copy would; the sorted rows are then
 * pasted over the selection in one go, one step in the undo history.
 */
function sortSelection(engine: Model, column: number, { descending, header }: SortOptions) {
  const selected = selectedArea(engine)
  if (column < selected.column || column >= selected.column + selected.width) throw new Error('The sort column is outside the selection')
  const copy = Model.fromBytes(engine.toBytes(), 'en')
  try {
    // Whole columns selected: only as far down as the sheet has anything.
    selectArea(copy, selected)
    const lastRow = copy.copyToClipboard().range[2]
    const top = selected.row + (header ? 1 : 0)
    const height = Math.min(selected.row + selected.height, lastRow + 1) - top
    if (height < 2) return
    const body: Area = { ...selected, row: top, height }
    const rowOf = (index: number): Area => ({ ...body, row: body.row + index, height: 1 })
    const clips = Array.from({ length: height }, (_, index) => {
      selectArea(copy, rowOf(index))
      return copy.copyToClipboard()
    })
    copy.updateRangeStyle({ ...body, column, width: 1 }, 'num_fmt', '0.00000000000000E+00')
    const keys = clips.map((_, index) => sortKey(copy, body.sheet, body.row + index, column))
    const order = keys.map((_, index) => index).sort((a, b) => compareKeys(keys[a]!, keys[b]!, descending))
    copy.undo()
    order.forEach((from, to) => {
      selectArea(copy, rowOf(to))
      copy.pasteFromClipboard(body.sheet, clips[from]!.range, clips[from]!.data, false)
    })
    selectArea(copy, body)
    const sorted = copy.copyToClipboard()
    selectArea(engine, body)
    engine.pasteFromClipboard(body.sheet, sorted.range, sorted.data, false)
  } finally {
    copy.free()
    selectArea(engine, selected)
  }
}

/** Selects the next cell showing `text` (`SpreadsheetModel.find`). */
function findText(engine: Model, text: string, { backwards, view }: FindOptions): string | null {
  const { sheet, row, column, top_row: topRow, left_column: leftColumn } = engine.getSelectedView()
  const [rows, columns] = extent(engine, sheet)
  const cells = rows * columns
  const wanted = text.toLocaleLowerCase()
  if (wanted === '' || cells === 0) return null
  // Cells numbered row by row from A1. A selected cell past the sheet's extent sits half way between two of them.
  const selected = row > rows ? cells - 0.5 : column > columns ? row * columns - 0.5 : (row - 1) * columns + column - 1
  const first = backwards ? Math.ceil(selected) - 1 : Math.floor(selected) + 1
  for (let step = 0; step < cells; step++) {
    const at = (((backwards ? first - step : first + step) % cells) + cells) % cells
    const [r, c] = [Math.floor(at / columns) + 1, (at % columns) + 1]
    if (!engine.getFormattedCellValue(sheet, r, c).toLocaleLowerCase().includes(wanted)) continue
    engine.setSelectedCell(r, c)
    if (view && !inView(engine, sheet, [topRow, leftColumn], [r, c], view)) engine.setTopLeftVisibleCell(r, c)
    return `${columnName(c)}${r}`
  }
  return null
}

/** Extends the selection to the data region's edge (`SpreadsheetModel.extendSelectionToEdge`). */
function extendToEdge(engine: Model, arrow: Arrow) {
  const { row, column, range } = engine.getSelectedView()
  const [r1, c1, r2, c2] = range
  // The engine keeps the range top left to bottom right: the far edge is the side the selected cell isn't on.
  const [farRow, farColumn] = [row === r1 ? r2 : r1, column === c1 ? c2 : c1]
  const vertical = arrow === 'ArrowUp' || arrow === 'ArrowDown'
  // The engine's own Ctrl+Arrow, from the far edge in the selected cell's column (or row); it scrolls the view to where it lands.
  engine.setSelectedCell(vertical ? farRow : row, vertical ? column : farColumn)
  engine.onNavigateToEdgeInDirection(arrow)
  const edge = engine.getSelectedView()
  engine.setSelectedCell(row, column)
  if (vertical) engine.setSelectedRange(Math.min(row, edge.row), c1, Math.max(row, edge.row), c2)
  else engine.setSelectedRange(r1, Math.min(column, edge.column), r2, Math.max(column, edge.column))
}

/** Whether a cell lies within a grid of `view`'s size scrolled to `topLeft`. */
function inView(engine: Model, sheet: number, [top, left]: [number, number], [row, column]: [number, number], { width, height }: { width: number; height: number }) {
  if (row < top || column < left) return false
  let bottom = 0
  for (let r = top; r <= row; r++) bottom += engine.getRowHeight(sheet, r)
  let right = 0
  for (let c = left; c <= column; c++) right += engine.getColumnWidth(sheet, c)
  return bottom <= height && right <= width
}

/** Rows of fields as a .csv written the way `format` says; an empty sheet is an empty file. */
function csvText(rows: string[][], { bom, delimiter, newline, finalNewline }: CsvFormat): string {
  if (rows.length === 0) return bom ? '\uFEFF' : ''
  // Never escapeFormulae: a formula is the cell's own text, written back as the file had it.
  const text = Papa.unparse(rows, { delimiter, newline, quotes: false, escapeFormulae: false })
  return `${bom ? '\uFEFF' : ''}${text}${finalNewline ? newline : ''}`
}

/**
 * A sheet's cells, row by row, from A1 to the last row and column with
 * anything in them; empty for an empty sheet. By default what was typed into
 * the first sheet.
 */
function usedRange(
  engine: Model,
  sheet = 0,
  field: (row: number, column: number) => string = (row, column) => engine.getCellContent(sheet, row, column),
): string[][] {
  const [lastRow, lastColumn] = usedExtent(engine, sheet)
  return Array.from({ length: lastRow }, (_, row) => Array.from({ length: lastColumn }, (_, column) => field(row + 1, column + 1)))
}

/** A sheet's last row and column with anything in them now; [0, 0] for an empty sheet. */
function usedExtent(engine: Model, sheet: number): [number, number] {
  const [rows, columns] = extent(engine, sheet)
  // The extent keeps cells emptied since; leave them out.
  let [lastRow, lastColumn] = [0, 0]
  for (let row = 1; row <= rows; row++) {
    for (let column = 1; column <= columns; column++) {
      if (engine.getCellContent(sheet, row, column) === '') continue
      lastRow = row
      lastColumn = Math.max(lastColumn, column)
    }
  }
  return [lastRow, lastColumn]
}

/** The last cell a sheet can have: never used, so it has the sheet's default style and width. */
const LAST_ROW = 1048576
const LAST_COLUMN = 16384

/** A cell's look, number format aside (a .csv keeps what it shows), and Excel's `'` for text, which isn't formatting. */
function look(engine: Model, sheet: number, row: number, column: number): string {
  const { num_fmt: _, quote_prefix: __, ...style } = engine.getCellStyle(sheet, row, column).style
  return JSON.stringify(style)
}

/** Whether any cell with anything in it, or that has had, looks other than the sheet's default. */
function isFormatted(engine: Model, sheet: number): boolean {
  const plain = look(engine, sheet, LAST_ROW, LAST_COLUMN)
  const [rows, columns] = extent(engine, sheet)
  for (let row = 1; row <= rows; row++) {
    for (let column = 1; column <= columns; column++) if (look(engine, sheet, row, column) !== plain) return true
  }
  return false
}

/** Whether any column with anything in it, or that has had, is wider or narrower than the sheet's default. */
function hasColumnWidths(engine: Model, sheet: number): boolean {
  const plain = engine.getColumnWidth(sheet, LAST_COLUMN)
  const [, columns] = extent(engine, sheet)
  return Array.from({ length: columns }, (_, column) => engine.getColumnWidth(sheet, column + 1)).some((width) => width !== plain)
}

/** How much of a sheet a Chat message carries, at most (Work Item 87). */
const CHAT_ROWS = 200
const CHAT_COLUMNS = 50
const CHAT_BYTES = 20_000

/** A sheet's last row and column with anything in them, or have had. */
function extent(engine: Model, sheet: number): [number, number] {
  // The engine's clipboard trims a whole-sheet selection to the sheet's extent.
  // A copy of the workbook is selected, so the grid's own selection stays put.
  const copy = Model.fromBytes(engine.toBytes(), 'en')
  try {
    copy.setSelectedSheet(sheet)
    copy.setSelectedRange(1, 1, 1048576, 16384)
    const [, , lastRow, lastColumn] = copy.copyToClipboard().range
    return [lastRow, lastColumn]
  } finally {
    copy.free()
  }
}

/** An area's A1 name: `B2:D4`, or `B2` for one cell. */
function areaName({ row, column, width, height }: Area): string {
  const corner = `${columnName(column)}${row}`
  return width === 1 && height === 1 ? corner : `${corner}:${columnName(column + width - 1)}${row + height - 1}`
}

function sheetIndex(engine: Model, sheet: string): number {
  const index = engine.getWorksheetsProperties().findIndex((properties) => properties.name === sheet)
  if (index < 0) throw new Error(`No sheet named ${sheet}`)
  return index
}

/** A 1-based column number as its letters: 28 is `AB`. */
function columnName(column: number): string {
  let name = ''
  for (let n = column; n > 0; n = Math.floor((n - 1) / 26)) name = String.fromCharCode(65 + ((n - 1) % 26)) + name
  return name
}

/** A column's letters as its 1-based number: `AB` is 28. */
function columnIndex(letters: string): number {
  if (!/^[A-Z]+$/.test(letters)) throw new Error(`Not a column: ${letters}`)
  return [...letters].reduce((sum, letter) => sum * 26 + letter.charCodeAt(0) - 64, 0)
}

/** `B12` as a 1-based [row, column]. */
function parseRef(ref: string): [number, number] {
  const match = /^([A-Z]+)(\d+)$/.exec(ref)
  if (!match) throw new Error(`Not an A1 reference: ${ref}`)
  return [Number(match[2]), columnIndex(match[1]!)]
}
