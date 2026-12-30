import { useState, type ReactNode } from 'react'
import type { QueueRankMove } from '../../../shared/boardMoves'
import type { BoardSettingsByRepo } from '../../../shared/boardSettings'
import { customFieldTooltip } from '../../../shared/customFieldValues'
import {
  customFieldCell,
  customFieldColumns,
  NO_TABLE_FILTER,
  type OutlinePlace,
  type RowMovePlan,
  type TableFilter,
  type TableRow,
} from '../../../shared/queueTable'
import type { StateSources } from '../../../shared/workItems'
import { SelectAllBox, SelectBox, SelectionBar, SelectionProvider, useSelection, useSelectionOf, type SelectionAction } from '../selection/selection'
import type { OpenWorkItem } from './BoardTab'
import { useHighlight } from './highlight'
import { TYPE_MARKERS } from './markers'
import { useRowMoves } from './useRowMoves'

/** One of a table's own columns, between the fixed ones (checkbox, stage slot, Type, ID, Title) and the row's actions. */
export interface TableColumn {
  /** Tells columns apart, when the header may not (a Custom field's display name); the header by default. */
  key?: string
  header: string
  className?: string
  cell: (row: TableRow) => ReactNode
}

/** How a row stands out: extra classes and `data-*` attributes (the Backlog's done flag). */
export interface RowMark {
  /** Its tint and edge. Selection layers its ring over them (story 50, #202), taking the place of its own tint. */
  className: string
  data: Record<`data-${string}`, string>
}

/** A heading over a run of rows (the Archive's months): rows with the same `key` in a row share one. */
export interface TableSection {
  key: string
  label: string
}

/** A row of a table, and with an `outline`, its place in the outline. */
export type QueueTableRow = TableRow & Partial<OutlinePlace>

/** A table shown as an outline (the Backlog's, Work Item 240): rows indented by `depth`, a Parent's collapsed by its toggle. */
export interface TableOutline {
  collapsed: ReadonlySet<string>
  toggle: (path: string) => void
}

/** An outline's collapsed rows, kept by the view that shows it; `toggle` collapses or expands one. */
export function useCollapsed(): TableOutline {
  const [collapsed, setCollapsed] = useState<ReadonlySet<string>>(new Set())
  const toggle = (path: string) => {
    const next = new Set(collapsed)
    if (!next.delete(path)) next.add(path)
    setCollapsed(next)
  }
  return { collapsed, toggle }
}

/**
 * A Queue table's filter (#202): title text, pills and "Only done ⚠" its view's own, the Repo the
 * Board tab's (`repo`, null for All Repos), which `patch` hands to `onRepo`. `unfiltered` when nothing narrows it.
 */
export function useTableFilter(
  repo: string | null,
  onRepo: (repo: string | null) => void,
): { filter: TableFilter; unfiltered: boolean; patch: (change: Partial<TableFilter>) => void } {
  const [own, setOwn] = useState<TableFilter>(NO_TABLE_FILTER)
  const patch = ({ repo: picked, ...change }: Partial<TableFilter>) => {
    if (picked !== undefined) onRepo(picked)
    if (Object.keys(change).length > 0) setOwn({ ...own, ...change })
  }
  return { filter: { ...own, repo }, unfiltered: own === NO_TABLE_FILTER && repo === null, patch }
}

/** A row's ID as its table shows it: `#N`, after its Repo's name when the Workspace has several Repos with Work Items. */
export function rowId(repos: readonly string[], nameOf: (repo: string) => string): (row: TableRow) => string {
  return (row) => `${repos.length > 1 ? `${nameOf(row.item.repo)} ` : ''}#${row.item.id}`
}

/** Re-ranking by hand: how rows move (`plan`, over the rows shown) and how the moves are written. */
export interface TableRerank {
  plan: RowMovePlan
  apply: (moves: QueueRankMove[]) => Promise<void>
}

/**
 * A Queue's table (the Backlog's, Work Item 235; the Archive's, 236): one
 * list of `rows` in the order given, headed by `section` where it changes, each with a select box, an empty
 * slot for phase two's stage icon, its type, Repo and ID (`idOf`) and title,
 * then the view's `columns` and its `actions`. Selecting works as on the
 * Board (Work Item 234), the whole table being one group, with a select-all
 * box in the header and a bar of the view's `bulk` moves. A click opens a
 * row beside the Board as a card does. With `rerank`, rows are dragged into
 * a new order and ⌥ + ↑ or ↓ moves the focused one. With `outline`, types
 * and titles are indented by `depth`, a Parent row has a ▸/▾ toggle, and a `context`
 * row is dimmed and can't be selected, dragged or acted on. The outline's Type column is wide enough for the
 * deepest row (Epic › Feature › User Story or Bug: two indents, the toggle and the marker), and its cells keep a gap
 * before the ID, so a marker never runs into it (Bug 245).
 */
export function QueueTable({
  label,
  toolbar,
  rows,
  columns,
  idOf,
  mark,
  actions,
  bulk,
  rerank,
  section,
  outline,
  selectable = true,
  empty,
  onOpen,
}: {
  /** The table's name, for its region. */
  label: string
  toolbar: ReactNode
  rows: readonly QueueTableRow[]
  columns: readonly TableColumn[]
  idOf: (row: TableRow) => string
  mark?: (row: TableRow) => RowMark | null
  actions?: (row: TableRow) => ReactNode
  bulk: readonly SelectionAction[]
  rerank?: TableRerank
  section?: (row: TableRow) => TableSection
  outline?: TableOutline
  /** False for a table with no selecting (the family view, #202): no select boxes, and a click only opens. */
  selectable?: boolean
  empty: string
  onOpen: OpenWorkItem
}) {
  const paths = selectable ? rows.flatMap((row) => (row.context ? [] : [row.item.path])) : []
  const selection = useSelection([paths])
  const moves = useRowMoves(rerank?.plan ?? STILL, selection.selected, rerank?.apply ?? (async () => {}))
  const handlers = rerank ? moves : { ref: moves.ref }
  const span = 6 + columns.length

  return (
    <SelectionProvider value={selectable ? selection : null}>
      <div
        className="flex min-h-0 flex-1 flex-col"
        onKeyDown={(event) => {
          if (event.key !== 'Escape' || selection.selected.length === 0) return
          event.preventDefault()
          selection.clear()
        }}
      >
        {toolbar}
        <div className="min-h-0 flex-1 overflow-auto px-3 pb-16">
          <table aria-label={label} className="w-full border-collapse text-sm">
            <thead className="bg-background text-muted-foreground sticky top-0 z-10 text-left text-xs">
              <tr className="border-border border-b">
                <th className="w-6 py-1 font-normal">
                  <SelectAllBox group={paths} label="Select all" />
                </th>
                <th className="w-5" aria-label="Stage" />
                <th className={`${outline ? 'w-32' : 'w-16'} font-medium`}>Type</th>
                <th className="w-28 font-medium">ID</th>
                <th className="font-medium">Title</th>
                {columns.map((column) => (
                  <th key={column.key ?? column.header} className={`font-medium ${column.className ?? ''}`}>
                    {column.header}
                  </th>
                ))}
                <th className="w-32" aria-label="Actions" />
              </tr>
            </thead>
            <tbody {...handlers}>
              {rows.length === 0 && (
                <tr>
                  <td colSpan={span} className="text-muted-foreground px-2 py-6 text-center italic">
                    {empty}
                  </td>
                </tr>
              )}
              {rows.map((row, index) => {
                const head = section?.(row)
                const fresh = head !== undefined && (index === 0 || section?.(rows[index - 1]!).key !== head.key)
                return [
                  fresh && (
                    <tr key={`section ${head.key}`} data-section={head.key}>
                      <th colSpan={span} scope="colgroup" className="px-1 pt-3 pb-1 text-left text-xs font-semibold">
                        {head.label}
                      </th>
                    </tr>
                  ),
                  <Row
                    key={row.item.path}
                    row={row}
                    columns={columns}
                    idOf={idOf}
                    mark={row.context ? null : (mark?.(row) ?? null)}
                    actions={row.context ? undefined : actions}
                    draggable={!!rerank && !row.context}
                    outline={outline}
                    onOpen={onOpen}
                  />,
                ]
              })}
            </tbody>
          </table>
        </div>
        <SelectionBar api={selection} actions={bulk} />
      </div>
    </SelectionProvider>
  )
}

/** A table that is never re-ranked moves nothing. */
const STILL: RowMovePlan = { carried: (paths) => [...paths], drop: () => null, step: () => null, landed: () => true }

function Row({
  row,
  columns,
  idOf,
  mark,
  actions,
  draggable,
  outline,
  onOpen,
}: {
  row: QueueTableRow
  columns: readonly TableColumn[]
  idOf: (row: TableRow) => string
  mark: RowMark | null
  actions?: (row: TableRow) => ReactNode
  draggable: boolean
  outline?: TableOutline
  onOpen: OpenWorkItem
}) {
  const { item } = row
  const label = `#${item.id} ${item.title}`
  const Line = row.context ? ContextRow : SelectableRow
  return (
    <Line path={item.path} label={label} draggable={draggable} mark={mark} context={row.context} onOpen={onOpen}>
      <td className="py-1">{!row.context && <SelectBox path={item.path} label={label} />}</td>
      <td>
        <span aria-hidden data-stage-slot className="inline-block size-3.5" />
      </td>
      <td className="pr-2 whitespace-nowrap">
        {outline ? (
          <Outlined row={row} outline={outline} label={label} copy>
            <TypeMarker type={item.type} />
          </Outlined>
        ) : (
          <TypeMarker type={item.type} />
        )}
      </td>
      <td className="text-muted-foreground text-xs whitespace-nowrap">{idOf(row)}</td>
      <td className="py-1 pr-2 break-words">
        {outline ? (
          <Outlined row={row} outline={outline} label={label}>
            <span className={row.context ? 'italic' : undefined}>{item.title}</span>
            {row.context === 'queue' && (
              <span data-context-queue={item.queue} title={`In the ${item.queue}: shown for the Work Items under it`} className="shrink-0 rounded border border-dashed px-1 text-[10px] leading-4 not-italic">
                {item.queue}
              </span>
            )}
          </Outlined>
        ) : (
          item.title
        )}
      </td>
      {columns.map((column) => (
        <td key={column.key ?? column.header} className={`pr-2 ${column.className ?? ''}`}>
          {column.cell(row)}
        </td>
      ))}
      <td className="text-right whitespace-nowrap">{actions?.(row)}</td>
    </Line>
  )
}

/** A row's Work Item type, as its coloured marker. */
function TypeMarker({ type }: { type: TableRow['item']['type'] }) {
  const marker = TYPE_MARKERS[type]
  return (
    <span className={`rounded px-1 text-xs font-medium ${marker.className}`} title={type}>
      {marker.label}
    </span>
  )
}

/**
 * A cell's content indented by the row's depth in the outline, after the Parent's ▸/▾ toggle (or its blank space).
 * The Type and Title cells both have one (Work Item 241). The Type cell's is a `copy` for the mouse: hidden from
 * assistive technology and not a Tab stop, so each row keeps one named toggle.
 */
function Outlined({ row, outline, label, copy = false, children }: { row: QueueTableRow; outline: TableOutline; label: string; copy?: boolean; children: ReactNode }) {
  const { item } = row
  const collapsed = outline.collapsed.has(item.path)
  return (
    <span className="flex items-start gap-1" style={{ paddingLeft: `${(row.depth ?? 0) * 1.25}rem` }}>
      {row.hasChildren ? (
        <button
          type="button"
          aria-label={copy ? undefined : `${collapsed ? 'Expand' : 'Collapse'} ${label}`}
          aria-expanded={copy ? undefined : !collapsed}
          aria-hidden={copy || undefined}
          tabIndex={copy ? -1 : undefined}
          data-outline-toggle
          className="text-muted-foreground hover:text-foreground w-3 shrink-0 text-xs leading-5"
          onClick={(event) => {
            event.stopPropagation()
            outline.toggle(item.path)
          }}
          onDoubleClick={(event) => event.stopPropagation()}
        >
          {collapsed ? '▸' : '▾'}
        </button>
      ) : (
        <span aria-hidden className="w-3 shrink-0" />
      )}
      {children}
    </span>
  )
}

/** The props a table row's element takes, a context row's as a selectable one's. */
interface LineProps {
  path: string
  label: string
  draggable: boolean
  mark: RowMark | null
  context?: OutlinePlace['context']
  onOpen: OpenWorkItem
  children: ReactNode
}

/** A row shown only for those under it (Work Item 240): dimmed, never selected or dragged, but it still opens. */
function ContextRow({ path, label, context, onOpen, children }: LineProps) {
  const highlight = useHighlight(path)
  return (
    <tr
      aria-label={label}
      data-path={path}
      data-context={context}
      {...highlight}
      tabIndex={0}
      draggable={false}
      className="border-border text-muted-foreground cursor-default border-b border-dashed opacity-70 outline-none select-none focus-visible:ring-1 focus-visible:ring-sky-500"
      onClick={(event) => {
        if (event.detail === 1 && !event.metaKey && !event.shiftKey) onOpen(path, { preview: true })
      }}
      onDoubleClick={() => onOpen(path, { preview: false })}
      onKeyDown={(event) => {
        if (event.target === event.currentTarget && event.key === 'Enter') onOpen(path, { preview: false })
      }}
    >
      {children}
    </tr>
  )
}

/** A row that selects as a card does, and otherwise opens: a click a Preview, a double-click or Enter for keeps. */
function SelectableRow({ path, label, draggable, mark, onOpen, children }: LineProps) {
  const selection = useSelectionOf()
  const selected = selection?.selection.paths.has(path) ?? false
  const highlight = useHighlight(path)
  return (
    <tr
      aria-label={label}
      data-path={path}
      data-selected={selected || undefined}
      tabIndex={0}
      draggable={draggable}
      {...mark?.data}
      {...highlight}
      className={`group border-border cursor-default border-b border-dashed outline-none select-none focus-visible:ring-1 focus-visible:ring-sky-500 ${
        mark?.className ?? (selected ? 'bg-sky-50' : 'hover:bg-muted/60')
      } ${selected ? 'inset-ring-1 inset-ring-sky-400' : ''}`}
      onClick={(event) => {
        if (selection?.click(path, event)) return
        if (event.detail === 1) onOpen(path, { preview: true })
      }}
      onDoubleClick={(event) => {
        if (event.metaKey || event.shiftKey || (selection?.selected.length ?? 0) > 0) return
        onOpen(path, { preview: false })
      }}
      onKeyDown={(event) => {
        if (event.target !== event.currentTarget) return
        if (event.key === 'Enter') onOpen(path, { preview: false })
        if (event.key === ' ' && selection) {
          event.preventDefault()
          selection.toggle(path)
        }
      }}
    >
      {children}
    </tr>
  )
}

/** The Parent's ID and title, and a small label with its Queue when it sits in another. */
export function ParentCell({ row }: { row: TableRow }) {
  const { parent, parentQueue } = row
  if (!parent) return <>—</>
  return (
    <span className="flex min-w-0 items-center gap-1">
      <span className="truncate" title={parent.title}>
        #{parent.id} {parent.title}
      </span>
      {parentQueue && (
        <span data-parent-queue={parentQueue} title={`The Parent is in the ${parentQueue}`} className="shrink-0 rounded border border-dashed px-1 text-[10px] leading-4">
          {parentQueue}
        </span>
      )}
    </span>
  )
}

/**
 * The chosen Custom fields of the Repos a table shows, as its columns (docs/specs/board-settings-custom-fields.md,
 * section 8): each headed by its display name, its cells the value as the card shows it with no pill border, cut
 * off with the card's tooltip, blank when empty. Display only, and never sorted by.
 */
export function customFieldTableColumns(repos: readonly string[], boards: BoardSettingsByRepo, sources: StateSources): TableColumn[] {
  return customFieldColumns(repos, boards, sources).map((column) => ({
    key: `custom:${column.referenceName}`,
    header: column.name,
    className: 'text-xs',
    cell: (row) => {
      const field = customFieldCell(row.item, column.referenceName, boards, sources)
      return (
        field && (
          <span data-custom-field={field.referenceName} title={customFieldTooltip(field)} className="block max-w-48 truncate">
            {field.text}
          </span>
        )
      )
    },
  }))
}
