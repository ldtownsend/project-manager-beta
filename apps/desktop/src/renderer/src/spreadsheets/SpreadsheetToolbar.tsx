import { ArrowDownAZ, ArrowDownUp, ArrowUpZA, Bold, FileDown, Italic, PaintBucket, Snowflake } from 'lucide-react'
import { useEffect, useRef, useState, type ReactNode, type RefObject } from 'react'
import { OpenInSystemAppButton } from '../FileBars'
import { messageOf } from '../tabFile'
import { NUMBER_FORMATS, type CellFormat, type SortOptions, type SpreadsheetModel } from './spreadsheetModel'

/** What each number format is called in the picker. */
const NUMBER_FORMAT_NAMES: Record<(typeof NUMBER_FORMATS)[number], string> = {
  general: 'General',
  '0': '0',
  '0.00': '0.00',
  '0%': '%',
  'yyyy-mm-dd': 'Date',
}

/** The fills the toolbar offers, Excel's standard colours. */
export const FILLS: { name: string; color: string }[] = [
  { name: 'Yellow', color: '#FFFF00' },
  { name: 'Orange', color: '#FFC000' },
  { name: 'Red', color: '#FF0000' },
  { name: 'Light green', color: '#92D050' },
  { name: 'Green', color: '#00B050' },
  { name: 'Light blue', color: '#00B0F0' },
  { name: 'Blue', color: '#0070C0' },
  { name: 'Purple', color: '#7030A0' },
]

/** What the toolbar shows: the selected cell's format, whether its sheet's first row is frozen, and what Sort can sort by. */
export interface ToolbarState {
  sheet: string
  style: CellFormat
  frozen: boolean
  /** The selection's columns, and the selected cell's to sort by at first; null when it spans one row, with nothing to sort. */
  sortBy: { columns: string[]; column: string } | null
}

/** Columns Sort offers at most: a whole row selected has 16,384. */
const SORT_COLUMNS = 100

/** The toolbar's state, read from the engine. Rendering never reads the engine itself: the React Compiler would keep a stale read. */
export function toolbarState(model: SpreadsheetModel): ToolbarState {
  const { sheet, ref } = model.selection()
  const { columns, rows, column } = model.selectedColumns()
  const sortBy = rows < 2 ? null : { columns: columns.slice(0, SORT_COLUMNS), column }
  return { sheet, style: model.style(sheet, ref), frozen: model.frozen(sheet).rows > 0, sortBy }
}

export interface SpreadsheetToolbarProps {
  path: string
  model: SpreadsheetModel
  /** The selected cell's format, as `toolbarState` last read it. */
  state: ToolbarState
  /** After the toolbar edits the workbook: the grid redraws and the edit is saved. */
  onEdit: () => void
  /** Writes a sheet to a new .csv and opens it (Work Item 107); only an .xlsx offers it. */
  onSaveAsCsv?: (sheet: string) => Promise<void>
}

/**
 * The app's toolbar over a Spreadsheet's grid (Work Item 83), standing in for
 * IronCalc's own: bold, italic, fill and number format for the selection, the
 * frozen first row of the sheet, and Sort for the selection (Work Item 84).
 * At its end, an .xlsx's Save as .csv (Work Item 107), and Open in Excel hands the file to the system's spreadsheet app (Work Item 75).
 * It shows the selected cell's format, read again each time the selection may have moved.
 */
export function SpreadsheetToolbar({ path, model, state: { sheet, style, frozen, sortBy }, onEdit, onSaveAsCsv }: SpreadsheetToolbarProps) {
  const format = (change: Partial<CellFormat>) => {
    model.format(change)
    onEdit()
  }
  const known = (NUMBER_FORMATS as readonly string[]).includes(style.numberFormat)
  return (
    <div role="toolbar" aria-label="Format" className="flex items-center gap-1 border-b px-2 py-1">
      <ToolButton label="Bold" pressed={style.bold} onClick={() => format({ bold: !style.bold })}>
        <Bold size={16} />
      </ToolButton>
      <ToolButton label="Italic" pressed={style.italic} onClick={() => format({ italic: !style.italic })}>
        <Italic size={16} />
      </ToolButton>
      <FillPicker fill={style.fill} onPick={(fill) => format({ fill })} />
      <select
        aria-label="Number format"
        className="hover:bg-accent bg-background h-7 rounded border px-1 text-sm"
        value={known ? style.numberFormat : ''}
        onChange={(event) => format({ numberFormat: event.target.value })}
      >
        {!known && (
          <option value="" disabled>
            Other
          </option>
        )}
        {NUMBER_FORMATS.map((code) => (
          <option key={code} value={code}>
            {NUMBER_FORMAT_NAMES[code]}
          </option>
        ))}
      </select>
      <span className="bg-border mx-1 h-5 w-px" />
      <ToolButton
        label="Freeze first row"
        pressed={frozen}
        onClick={() => {
          model.freezeRows(sheet, frozen ? 0 : 1)
          onEdit()
        }}
      >
        <Snowflake size={16} />
        <span className="text-sm">Freeze first row</span>
      </ToolButton>
      <SortPicker
        sortBy={sortBy}
        onSort={(column, options) => {
          model.sort(column, options)
          onEdit()
        }}
      />
      <span className="ml-auto flex items-center gap-1">
        {onSaveAsCsv && <SaveAsCsv model={model} onSave={onSaveAsCsv} />}
        <OpenInSystemAppButton path={path} className="h-7 text-sm" />
      </span>
    </div>
  )
}

function ToolButton({ label, pressed, onClick, children }: { label: string; pressed: boolean; onClick: () => void; children: ReactNode }) {
  return (
    <button
      type="button"
      aria-label={label}
      title={label}
      aria-pressed={pressed}
      className="hover:bg-accent aria-pressed:bg-accent flex h-7 min-w-7 items-center justify-center gap-1 rounded px-1"
      onClick={onClick}
    >
      {children}
    </button>
  )
}

/** Closes a popup on a press outside its box. */
function useCloseOutside(open: boolean, box: RefObject<HTMLDivElement | null>, close: () => void) {
  useEffect(() => {
    if (!open) return
    const outside = (event: PointerEvent) => !box.current?.contains(event.target as Node) && close()
    // Captured: the grid keeps its pointer events to itself.
    document.addEventListener('pointerdown', outside, true)
    return () => document.removeEventListener('pointerdown', outside, true)
  }, [open, box, close])
}

/** The fill button and its menu of colours, the current one checked. */
function FillPicker({ fill, onPick }: { fill: string | null; onPick: (fill: string | null) => void }) {
  const [open, setOpen] = useState(false)
  const box = useRef<HTMLDivElement>(null)
  useCloseOutside(open, box, () => setOpen(false))
  const pick = (color: string | null) => {
    setOpen(false)
    onPick(color)
  }
  const current = fill?.toUpperCase() ?? null
  return (
    <div ref={box} className="relative" onKeyDown={(event) => event.key === 'Escape' && setOpen(false)}>
      <button
        type="button"
        aria-label="Fill colour"
        title="Fill colour"
        aria-haspopup="menu"
        aria-expanded={open}
        className="hover:bg-accent flex h-7 min-w-7 flex-col items-center justify-center rounded px-1"
        onClick={() => setOpen(!open)}
      >
        <PaintBucket size={14} />
        <span className="h-1 w-4 rounded-sm border" style={{ background: fill ?? 'transparent' }} />
      </button>
      {open && (
        <div
          role="menu"
          aria-label="Fill colour"
          className="bg-popover absolute top-full left-0 z-50 mt-1 grid grid-cols-4 gap-1 rounded border p-2 shadow"
        >
          {FILLS.map(({ name, color }) => (
            <button
              key={color}
              type="button"
              role="menuitemradio"
              aria-checked={current === color}
              aria-label={name}
              title={name}
              className="aria-checked:ring-ring size-6 rounded border aria-checked:ring-2"
              style={{ background: color }}
              onClick={() => pick(color)}
            />
          ))}
          <button
            type="button"
            role="menuitemradio"
            aria-checked={current === null}
            className="hover:bg-accent col-span-4 rounded border px-2 text-sm"
            onClick={() => pick(null)}
          >
            No fill
          </button>
        </div>
      )}
    </div>
  )
}

/**
 * The Sort button and its popup: the column to sort by (the selected cell's
 * to start with), whether the first row is a header, and which way.
 */
function SortPicker({ sortBy, onSort }: { sortBy: ToolbarState['sortBy']; onSort: (column: string, options: SortOptions) => void }) {
  const [open, setOpen] = useState(false)
  const [column, setColumn] = useState('')
  const [header, setHeader] = useState(false)
  const box = useRef<HTMLDivElement>(null)
  useCloseOutside(open, box, () => setOpen(false))
  const sort = (descending: boolean) => {
    setOpen(false)
    onSort(column, { descending, header })
  }
  return (
    <div ref={box} className="relative" onKeyDown={(event) => event.key === 'Escape' && setOpen(false)}>
      <button
        type="button"
        aria-label="Sort"
        title="Sort"
        aria-haspopup="dialog"
        aria-expanded={open}
        disabled={sortBy === null}
        className="hover:bg-accent flex h-7 min-w-7 items-center justify-center gap-1 rounded px-1 disabled:opacity-50"
        onClick={() => {
          if (sortBy) setColumn(sortBy.columns.includes(sortBy.column) ? sortBy.column : sortBy.columns[0]!)
          setOpen(!open)
        }}
      >
        <ArrowDownUp size={16} />
        <span className="text-sm">Sort</span>
      </button>
      {open && sortBy && (
        <div role="dialog" aria-label="Sort" className="bg-popover absolute top-full left-0 z-50 mt-1 flex w-64 flex-col gap-2 rounded border p-2 text-sm shadow">
          <label className="flex items-center justify-between gap-2">
            Sort by
            <select aria-label="Sort by" className="bg-background h-7 rounded border px-1" value={column} onChange={(event) => setColumn(event.target.value)}>
              {sortBy.columns.map((letter) => (
                <option key={letter} value={letter}>
                  Column {letter}
                </option>
              ))}
            </select>
          </label>
          <label className="flex items-center gap-2">
            <input type="checkbox" checked={header} onChange={(event) => setHeader(event.target.checked)} />
            Header row
          </label>
          <div className="flex gap-2">
            <button type="button" className="hover:bg-accent flex flex-1 items-center justify-center gap-1 rounded border px-2 py-1" onClick={() => sort(false)}>
              <ArrowDownAZ size={14} />
              Ascending
            </button>
            <button type="button" className="hover:bg-accent flex flex-1 items-center justify-center gap-1 rounded border px-2 py-1" onClick={() => sort(true)}>
              <ArrowUpZA size={14} />
              Descending
            </button>
          </div>
        </div>
      )}
    </div>
  )
}

/**
 * Save as .csv (Work Item 107): writes the sheet on screen to a new .csv. A
 * .csv holds one sheet of plain values, so when the workbook has more than
 * that, a popup first says what the .csv won't keep.
 */
function SaveAsCsv({ model, onSave }: { model: SpreadsheetModel; onSave: (sheet: string) => Promise<void> }) {
  const [leftBehind, setLeftBehind] = useState<{ sheet: string; losses: string[] } | null>(null)
  const [error, setError] = useState<string>()
  const box = useRef<HTMLDivElement>(null)
  useCloseOutside(leftBehind !== null, box, () => setLeftBehind(null))
  const save = (sheet: string) => {
    setLeftBehind(null)
    onSave(sheet).catch((reason: unknown) => setError(`Couldn't save as .csv: ${messageOf(reason)}`))
  }
  return (
    <div ref={box} className="relative flex items-center gap-1" onKeyDown={(event) => event.key === 'Escape' && setLeftBehind(null)}>
      {error && (
        <span role="alert" className="text-destructive text-sm">
          {error}
        </span>
      )}
      <button
        type="button"
        aria-haspopup="dialog"
        aria-expanded={leftBehind !== null}
        className="hover:bg-accent flex h-7 items-center justify-center gap-1 rounded px-1 text-sm"
        onClick={() => {
          setError(undefined)
          // Read at the click, not in render: the sheet on screen and what it holds now.
          const { sheet } = model.selection()
          const losses = model.csvLeavesBehind(sheet)
          if (losses.length === 0) save(sheet)
          else setLeftBehind(leftBehind ? null : { sheet, losses })
        }}
      >
        <FileDown size={16} />
        Save as .csv
      </button>
      {leftBehind && (
        <div role="dialog" aria-label="Save as .csv" className="bg-popover absolute top-full right-0 z-50 mt-1 flex w-72 flex-col gap-2 rounded border p-2 text-sm shadow">
          <p>
            A .csv holds one sheet of plain values: {leftBehind.sheet} as it shows. It won't keep {listed(leftBehind.losses)}.
          </p>
          <div className="flex justify-end gap-2">
            <button type="button" className="hover:bg-accent rounded border px-2 py-1" onClick={() => setLeftBehind(null)}>
              Cancel
            </button>
            <button type="button" className="hover:bg-accent rounded border px-2 py-1 font-medium" onClick={() => save(leftBehind.sheet)}>
              Save
            </button>
          </div>
        </div>
      )}
    </div>
  )
}

/** `a, b and c`. */
function listed(items: string[]): string {
  return items.length < 2 ? items.join('') : `${items.slice(0, -1).join(', ')} and ${items.at(-1)}`
}
