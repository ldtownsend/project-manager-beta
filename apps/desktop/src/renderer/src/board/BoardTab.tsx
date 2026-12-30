import type { IDockviewPanelProps } from 'dockview-react'
import { useEffect, useRef, useState, type CSSProperties, type ReactNode } from 'react'
import {
  arrangeBoard,
  boardRepo,
  boardView,
  queueCounts,
  savedBoardView,
  withTypes,
  type BoardBand,
  type BoardBox,
  type BoardColumn,
  type BoardView,
  type BoardWorkItem,
  type DueBadge,
  type DueTone,
  type QueueCounts,
} from '../../../shared/board'
import { formatDay } from '../../../shared/calendar'
import { QUEUES, stateBlock, statesFor, type Queue, type State, type WorkItem, type WorkItemType } from '../../../shared/workItems'
import type { FileItem, PanelParams } from '../shell/items'
import { openItem, openSettings, type OpenOptions } from '../shell/tabs'
import { useWorkspaceName } from '../shell/workspaceName'
import { repoName } from '../workItems/repos'
import { useStateSources, useWorkItemsState } from '../workItems/useWorkItems'
import { useBoardSettings } from '../settings/useBoardSettings'
import { boardSection } from '../settings/sections'
import { boardFilterRows } from '../../../shared/boardFieldFilters'
import { columnMenuChanges, knownBoardStates } from '../../../shared/boardSettings'
import { ColumnMenu, type ColumnMenuAt } from './ColumnMenu'
import { SelectAllBox, SelectBox, SelectionBar, SelectionProvider, useSelection, useSelectionOf, type SelectionAction } from '../selection/selection'
import { announceChanges } from '../workspaceChanges'
import { AddWorkItem } from './AddWorkItem'
import { BoardSync } from './BoardSync'
import { BoardFilter } from './BoardFilter'
import { FilterBar, type FilterBarValue } from './FilterBar'
import { useBoardMoves } from './useBoardMoves'
import { ArchiveTable } from './ArchiveTable'
import { BacklogTable } from './BacklogTable'
import { FamilyTable } from './FamilyTable'
import { OpenWorkItemsContext, useHighlight, useOpenWorkItems } from './highlight'
import { CustomFieldPills, Tags, TYPE_MARKERS } from './markers'
import { WorkItemMenu, type WorkItemMenuAt } from './WorkItemMenu'

/** Opens a Work Item from the Board, beside it; `preview` for a single click. */
export type OpenWorkItem = (path: string, options: Pick<OpenOptions, 'preview'>) => void

/**
 * A Board tab, switched between the Backlog, Active and the Archive (Work
 * Item 233). On Active it is the Board: the Active Work Items at the levels
 * its type pills choose (#202), in a Column per State they may be in (the
 * Workspace's, Work Item 226, or an ADO process's), each Repo a band
 * across them and each Epic and Feature a box spanning the Columns its
 * descendants are in (Work Item 136), kept current by `useWorkItems`. Its
 * view (Queue, pills, Repo, filters) lives in the panel's params, so each Board
 * tab keeps its own and the saved layout restores it. With a family in the view,
 * the tab shows that Epic's or Feature's family across every Queue instead (#202).
 *
 * The layout is one CSS grid of a track per Column: the Column headers, then
 * each band as a subgrid over all of them, each box as a subgrid over the
 * Columns it covers, so cards line up with the Columns however deep the box.
 */
export function BoardTab(props: IDockviewPanelProps<PanelParams>) {
  // The Work Items open in this window's Tabs, highlighted on every view (#202, Work Item 248).
  const openWorkItems = useOpenWorkItems(props.containerApi)
  return (
    <OpenWorkItemsContext.Provider value={openWorkItems}>
      <BoardTabView {...props} />
    </OpenWorkItemsContext.Provider>
  )
}

function BoardTabView({ params, api, containerApi }: IDockviewPanelProps<PanelParams>) {
  const { items: checked, error } = useWorkItemsState()
  const states = useStateSources()
  // Each Repo's chosen Columns (spec section 3); until first read, every Column shows, as before.
  const { boards, save: saveBoard } = useBoardSettings()
  const [menu, setMenu] = useState<WorkItemMenuAt | null>(null)
  const [columnMenu, setColumnMenu] = useState<ColumnMenuAt | null>(null)
  // A saved field filter that no Repo chooses any more is dropped (spec section 9), and the view saved without it.
  const view = boardView(params.board, boards)
  const saveView = (next: BoardView) => api.updateParameters({ ...params, board: savedBoardView(next) })
  const dropped = Object.keys(view.filter.fields ?? {}).length < Object.keys(boardView(params.board).filter.fields ?? {}).length
  useEffect(() => {
    if (dropped) saveView(view)
  })
  const setView = (patch: Partial<BoardView>) => saveView({ ...view, ...patch })
  // The one Repo of the tab (#202), shared by its three views; remembered as the Workspace's last pick too.
  const withRepo = (next: BoardView, repo: string | null): BoardView => {
    void window.desktop.layout.setBoardRepo(repo).catch((error: unknown) => console.error(error))
    return { ...next, repo }
  }
  const setRepo = (repo: string | null) => saveView(withRepo(view, repo))
  // Active's part of the shared filter bar: its title text, pills and Repo live in the tab's view.
  const setActiveBar = (change: Partial<FilterBarValue>) => {
    let next: BoardView = change.types ? withTypes(view, change.types) : view
    if (change.text !== undefined) next = { ...next, filter: { ...next.filter, text: change.text } }
    if (change.repo !== undefined) next = withRepo(next, change.repo)
    saveView(next)
  }
  useStartingRepo(params, (repo) => saveView({ ...view, repo }))

  // The family view (Work Item 247) shows in place of the Queue's view, which stays mounted so × finds its filters as they were.
  const family = view.family
  const leaveFamily = (): BoardView => {
    const { family: _, ...rest } = view
    return rest
  }

  // A Work Item opens in the Tab group beside this Board's (splitting if there's none), so the Board stays showing.
  const open: OpenWorkItem = (path, { preview }) => {
    api.setActive()
    openItem(containerApi, { kind: 'workItem', path } satisfies FileItem, { toSide: true, preview })
  }

  const board = arrangeBoard(checked ?? [], view, new Date(), states, boards ?? {})
  // Selecting is per Column (Work Item 234); off Active nothing on the Board is shown, so nothing stays selected.
  const groups = view.queue === 'Active' ? board.columns.map((column) => column.workItems.map((entry) => entry.item.path)) : []
  const selection = useSelection(groups)
  const moves = useBoardMoves(board, selection.selected, states)
  const workspaceName = useWorkspaceName()
  const names = board.columns.map((column) => column.name)
  if (error) {
    return (
      <section aria-label="Board" className="h-full p-4">
        <p role="alert" className="text-destructive">
          {error}
        </p>
      </section>
    )
  }
  if (!checked) return <section aria-label="Board" className="h-full" />
  // With more than one Repo holding Work Items, each band is headed by its Repo's name.
  const byRepo = board.repos.length > 1
  const nameOf = (repo: string) => repoName(repo, workspaceName)
  const statesOf = (item: WorkItem) => statesFor(states, item.repo, item.type).map((state) => state.name)
  const counts = queueCounts(checked)
  // A remembered Repo that holds no Work Items any more is All Repos (#202); the view keeps it.
  const repo = boardRepo(view.repo, board.repos)
  // The Repos whose chosen Columns the Board shows, as `arrangeBoard` takes them; a Column header's Hide and Keep write theirs.
  const columnRepos = repo !== null ? [repo] : board.repos.length > 0 ? board.repos : ['']
  const toggleColumn = (at: ColumnMenuAt) => {
    for (const { repo: changed, columns } of columnMenuChanges(boards ?? {}, columnRepos, (r) => knownBoardStates(states, r), at.state, !at.chosen)) {
      saveBoard(changed, { columns })
    }
  }

  // A bulk move changes only the selected Work Items' Queue: a Feature's unselected User Stories and Bugs stay where they are.
  const moveTo = (queue: Queue): SelectionAction => ({
    label: `Move to ${queue}`,
    run: async (paths) => announceChanges((await window.desktop.workItems.setQueue(paths, queue)).written),
  })

  return (
    <section
      aria-label="Board"
      className="relative flex h-full flex-col overflow-hidden"
      onKeyDown={(event) => {
        if (event.key !== 'Escape' || menu || selection.selected.length === 0) return
        event.preventDefault()
        selection.clear()
      }}
      onContextMenu={(event) => {
        // A card or table row by its `data-path`, or an Epic's or Feature's box header by its box's.
        const target = event.target as HTMLElement
        // An Active Board Column's header has its own menu (spec section 3).
        const header = target.closest<HTMLElement>('[data-column-header]')
        const column = header && board.columns.find((c) => c.name === header.dataset.columnHeader)
        if (column && view.queue === 'Active') {
          event.preventDefault()
          setColumnMenu({ state: column.name, chosen: column.chosen, x: event.clientX, y: event.clientY })
          return
        }
        const path =
          target.closest('[data-path]')?.getAttribute('data-path') ?? target.closest('[data-box-header]')?.closest('[data-box]')?.getAttribute('data-box')
        const found = checked.find((c) => c.status === 'valid' && c.path === path)
        if (found?.status !== 'valid') return
        event.preventDefault()
        setMenu({ item: found.item, x: event.clientX, y: event.clientY })
      }}
    >
      <div className="border-border flex flex-wrap items-center gap-3 border-b px-3 py-2">
        {/* No Queue is picked while the family shows; picking one leaves it (#202). */}
        <QueueSwitch queue={family === undefined ? view.queue : null} counts={counts} onChange={(queue) => saveView({ ...leaveFamily(), queue })} />
        <BoardSync />
      </div>
      {family !== undefined && <FamilyTable checked={checked} root={family} states={states} boards={boards ?? {}} nameOf={nameOf} onOpen={open} onClose={() => saveView(leaveFamily())} />}
      <div className={family === undefined ? 'contents' : 'hidden'}>
        {view.queue === 'Active' ? (
          <SelectionProvider value={selection}>
            {/* The same filter bar as the Backlog's and the Archive's (#202), its pills choosing the Board's levels, then Active's Filter button. */}
            <FilterBar
              name="Active"
              value={{ text: view.filter.text, types: view.types, repo }}
              repos={board.repos}
              nameOf={nameOf}
              onChange={setActiveBar}
            >
              <BoardFilter
                view={view}
                checked={checked}
                repos={byRepo ? board.repos : []}
                fields={boardFilterRows(states, boards ?? {}, columnRepos, view.filter)}
                nameOf={nameOf}
                onChange={(filter) => setView({ filter })}
              />
            </FilterBar>
            <div
              {...moves}
              className="grid min-h-0 flex-1 content-start gap-x-3 gap-y-3 overflow-auto px-3 pb-3"
              style={{ gridTemplateColumns: `repeat(${names.length}, minmax(16rem, 1fr))` }}
            >
              {board.columns.map((column, index) => (
                <ColumnHeader key={column.name} column={column} group={groups[index]} />
              ))}
              {board.bands.map((band) => (
                <BoardBandView
                  key={band.repo}
                  band={band}
                  columns={names}
                  name={byRepo ? nameOf(band.repo) : null}
                  add={<AddWorkItem view={view} checked={checked} repo={band.repo} repoName={byRepo ? nameOf(band.repo) : undefined} />}
                  isFirst={(item) => item.state === statesOf(item)[0]}
                  onOpen={open}
                />
              ))}
            </div>
            <SelectionBar api={selection} actions={[moveTo('Backlog'), moveTo('Archive')]} />
          </SelectionProvider>
        ) : view.queue === 'Backlog' ? (
          <BacklogTable checked={checked} states={states} boards={boards ?? {}} repo={repo} onRepo={setRepo} nameOf={nameOf} onOpen={open} />
        ) : (
          <ArchiveTable checked={checked} repo={repo} onRepo={setRepo} states={states} boards={boards ?? {}} nameOf={nameOf} onOpen={open} />
        )}
      </div>
      {columnMenu && (
        <ColumnMenu
          at={columnMenu}
          allRepos={columnRepos.length > 1}
          onToggle={() => toggleColumn(columnMenu)}
          // On All Repos, the first Repo shown's page (home first); the Settings tree lists the others beside it.
          onSettings={() => openSettings(containerApi, boardSection(columnRepos[0]!))}
          onClose={() => setColumnMenu(null)}
        />
      )}
      {menu && (
        <WorkItemMenu
          at={menu}
          checked={checked}
          states={statesOf(menu.item)}
          blocked={stateBlock(states, menu.item.repo, menu.item.type)}
          tabArea={containerApi}
          onOpen={open}
          onShowFamily={(path) => setView({ family: path })}
          onClose={() => setMenu(null)}
        />
      )}
    </section>
  )
}

/**
 * A Board tab opened with no saved view starts on the Repo picked last in the
 * Workspace (#202): once it's loaded, `start` saves it into the view, unless
 * the tab has a view of its own by then or the last pick was All Repos.
 */
function useStartingRepo(params: PanelParams, start: (repo: string) => void) {
  const latest = useRef({ params, start })
  latest.current = { params, start }
  const fresh = params.board === undefined
  useEffect(() => {
    if (!fresh) return
    let cancelled = false
    window.desktop.layout.boardRepo().then(
      (repo) => {
        if (!cancelled && repo !== null && latest.current.params.board === undefined) latest.current.start(repo)
      },
      (error: unknown) => console.error(error),
    )
    return () => {
      cancelled = true
    }
    // Only on opening: a view saved since then is the tab's own.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])
}

/**
 * Backlog | Active | Archive, each with how many Work Items it holds; the
 * Backlog's also flags its done Work Items as ⚠ N.
 */
export function QueueSwitch({ queue, counts, onChange }: { /** Null while the family view shows. */ queue: Queue | null; counts: QueueCounts; onChange: (queue: Queue) => void }) {
  return (
    <div role="radiogroup" aria-label="Queue" className="border-border flex overflow-hidden rounded border">
      {QUEUES.map((option) => (
        <button
          key={option}
          type="button"
          role="radio"
          aria-checked={option === queue}
          data-queue={option}
          className={`flex items-center gap-1.5 px-2 py-0.5 ${option === queue ? 'bg-muted font-medium' : 'hover:bg-muted/60'}`}
          onClick={() => onChange(option)}
        >
          {option}
          <span data-count className="text-muted-foreground text-xs">
            {counts[option]}
          </span>
          {option === 'Backlog' && counts.doneInBacklog > 0 && (
            <span
              data-done-in-backlog
              title={`${counts.doneInBacklog} done Work Item${counts.doneInBacklog === 1 ? '' : 's'} in the Backlog`}
              className="rounded bg-amber-100 px-1 text-[11px] text-amber-900"
            >
              ⚠ {counts.doneInBacklog}
            </span>
          )}
        </button>
      ))}
    </div>
  )
}

/** A Column's heading, stuck to the top of the Board as it scrolls: its name, ✓ for a done State, and how many Work Items it holds. */
export function ColumnHeader({ column, group }: { column: BoardColumn; /** Its Work Items' paths, for its select-all box. */ group?: readonly string[] }) {
  return (
    <h3
      data-column-header={column.name}
      data-done={column.done || undefined}
      // A State no Repo shown has chosen, here only while it holds a card the view shows (spec section 3).
      data-unchosen={column.chosen ? undefined : ''}
      title={column.chosen ? undefined : 'Not chosen: shows while it holds Work Items'}
      className={`bg-background text-muted-foreground sticky top-0 z-10 flex items-center gap-1.5 px-2 pt-3 pb-1 text-xs font-semibold tracking-wide uppercase ${
        column.chosen ? '' : 'border-muted-foreground/40 border-b border-dashed opacity-70'
      }`}
    >
      {group && <SelectAllBox group={group} label={`Select all in ${column.name}`} />}
      <span className={column.chosen ? undefined : 'italic'}>{column.name}</span>
      {column.done && (
        <span title="A done State" className="text-green-700">
          ✓
        </span>
      )}
      <span aria-hidden className="ml-auto">
        {column.workItems.length}
      </span>
    </h3>
  )
}

/**
 * The State badge on an Epic or Feature header, in colours apart from the type markers (Epic orange, Feature purple):
 * green in a done State, grey in its first State, cyan in any other.
 */
const STATE_BADGES = {
  first: 'bg-zinc-200 text-zinc-700',
  between: 'bg-cyan-100 text-cyan-800',
  done: 'bg-green-100 text-green-800',
} as const

/** The box's border and header colour by its Parent's type. */
const BOX_BORDERS: Record<WorkItemType, string> = {
  Epic: 'border-orange-300/80',
  Feature: 'border-violet-300/80',
  'User Story': 'border-border',
  Bug: 'border-border',
  Issue: 'border-border',
}

/** Where a box or cell goes in the grid of its container, whose first Column is `offset`; rows count from 1, row 1 being the container's header. */
const place = (from: number, to: number, row: number, offset: number): CSSProperties => ({
  gridColumn: `${from - offset + 1} / ${to - offset + 2}`,
  gridRow: row + 2,
})

/**
 * One Repo's band across the Columns (`columns`, their States' names): a header with the Repo's name
 * (`name`, or none on a Board with one Repo) and the band's "new work-item +",
 * then its boxes in rows and, when no box is drawn (Epic cards), its cards in `cells`.
 */
export function BoardBandView({
  band,
  columns,
  name,
  add,
  isFirst,
  onOpen,
}: {
  band: BoardBand
  columns: readonly State[]
  name: string | null
  add: ReactNode
  /** Whether a Work Item is in the first of its States, as its box header's badge shows. */
  isFirst: (item: WorkItem) => boolean
  onOpen: OpenWorkItem
}) {
  return (
    <section
      role="group"
      aria-label={name ?? 'Work Items'}
      data-repo={band.repo}
      className="bg-muted/40 col-span-full grid grid-cols-subgrid gap-y-2 rounded p-2"
    >
      <div className="col-span-full flex items-center gap-3" style={{ gridRow: 1 }}>
        {name !== null && (
          <h4 className="truncate text-sm font-semibold" title={name}>
            {name}
          </h4>
        )}
        {add}
      </div>
      {band.boxes.map((box) => (
        <BoardBoxView key={box.parent?.path ?? 'unparented'} box={box} columns={columns} offset={0} isFirst={isFirst} onOpen={onOpen} />
      ))}
      {/* The band's own cells hold its cards when no box is drawn; otherwise they are empty and only keep the Columns droppable. */}
      {columns.map((column, index) => (
        <Cell key={column} name={column} entries={band.cells[index]!} style={place(index, index, band.rows, 0)} onOpen={onOpen} />
      ))}
    </section>
  )
}

/**
 * An Epic or Feature box: a header in each covered Column (the first in full,
 * the rest a short repeat, so the box is named wherever it is seen), the
 * boxes inside in rows, then its cells. Headers carry no `data-path`, so moves
 * pass them by; the right-click menu finds them by the box's `data-box`. The
 * Unparented box (`parent` null) is a plain row headed "Unparented".
 */
export function BoardBoxView({
  box,
  columns,
  offset,
  isFirst,
  onOpen,
}: {
  box: BoardBox
  columns: readonly State[]
  offset: number
  isFirst: (item: WorkItem) => boolean
  onOpen: OpenWorkItem
}) {
  const { parent, from, to } = box
  const covered = columns.slice(from, to + 1).map((_, i) => from + i)
  const label = parent ? `#${parent.id} ${parent.title}` : 'Unparented'
  const cells = covered.map((index) => (
    <Cell key={index} name={columns[index]!} entries={box.cells[index]!} style={place(index, index, box.rows, from)} onOpen={onOpen} />
  ))
  const inner = box.boxes.map((b) => (
    <BoardBoxView key={b.parent?.path ?? 'unparented'} box={b} columns={columns} offset={from} isFirst={isFirst} onOpen={onOpen} />
  ))
  if (!parent) {
    return (
      <div role="group" aria-label={label} data-box="unparented" className="grid grid-cols-subgrid gap-y-1.5" style={place(from, to, box.row, offset)}>
        <div className="text-muted-foreground col-span-full px-1 text-xs italic" style={{ gridRow: 1 }}>
          {label}
        </div>
        {inner}
        {cells}
      </div>
    )
  }
  return (
    <div
      role="group"
      aria-label={label}
      data-box={parent.path}
      data-from={columns[from]}
      data-to={columns[to]}
      className={`bg-background/60 grid grid-cols-subgrid gap-y-1.5 rounded-md border p-1.5 ${BOX_BORDERS[parent.type]}`}
      style={place(from, to, box.row, offset)}
    >
      {covered.map((index) => (
        <div key={index} style={{ gridColumn: index - from + 1, gridRow: 1 }}>
          <BoxHeader parent={parent} label={label} full={index === from} first={isFirst(parent)} onOpen={onOpen} />
        </div>
      ))}
      {inner}
      {cells}
    </div>
  )
}

/** One Column's cards inside a box or band: a list named for the Column, so every cell of a Column reads as part of it. */
function Cell({ name, entries, style, onOpen }: { name: State; entries: BoardWorkItem[]; style: CSSProperties; onOpen: OpenWorkItem }) {
  return (
    <ul aria-label={`${name} Column`} data-column={name} className="flex min-h-2 flex-col gap-1.5" style={style}>
      {entries.map((entry) => (
        <BoardWorkItemView key={entry.item.path} entry={entry} onOpen={onOpen} />
      ))}
    </ul>
  )
}

/**
 * An Epic's or Feature's header in one Column of its box: type marker, ID,
 * title, its own State as a badge (its position no longer shows it) and tags
 * when `full`, the first covered Column; a short repeat of its name in the
 * others. Opens it like a card.
 */
function BoxHeader({
  parent,
  label,
  full,
  first,
  onOpen,
}: {
  parent: WorkItem
  label: string
  full: boolean
  /** Whether it is in the first of its States. */
  first: boolean
  onOpen: OpenWorkItem
}) {
  const marker = TYPE_MARKERS[parent.type]
  const highlight = useHighlight(parent.path)
  return (
    <div
      role="button"
      tabIndex={full ? 0 : -1}
      aria-label={full ? label : undefined}
      aria-hidden={!full}
      data-parent-id={parent.id}
      data-box-header={full ? 'full' : 'short'}
      {...highlight}
      className="hover:bg-muted/60 flex min-w-0 cursor-default flex-col gap-0.5 rounded px-1 py-0.5 select-none"
      onClick={(event) => {
        if (event.detail === 1) onOpen(parent.path, { preview: true })
      }}
      onDoubleClick={() => onOpen(parent.path, { preview: false })}
      onKeyDown={(event) => {
        if (event.key === 'Enter' && event.target === event.currentTarget) onOpen(parent.path, { preview: false })
      }}
    >
      <div className="flex items-start gap-1.5 text-xs">
        <span className={`shrink-0 rounded px-1 font-medium ${marker.className}`} title={parent.type}>
          {marker.label}
        </span>
        <span className="text-muted-foreground shrink-0">#{parent.id}</span>
        <span className={`min-w-0 font-medium ${full ? 'line-clamp-2' : 'text-muted-foreground truncate'}`} title={parent.title}>
          {parent.title}
        </span>
        {full &&
          (parent.queue === 'Active' ? (
            <StateBadge state={parent.state} tone={parent.done ? 'done' : first ? 'first' : 'between'} />
          ) : (
            <span
              data-parent-queue={parent.queue}
              title="The Parent itself sits in another Queue; its box still draws around its Active children."
              className="ml-auto shrink-0 rounded border border-dashed px-1 text-[11px] leading-4"
            >
              Parent in {parent.queue}
            </span>
          ))}
      </div>
      {full && <Tags tags={parent.tags} />}
    </div>
  )
}

/** A Parent's own State, as a small pill after its name. */
function StateBadge({ state, tone }: { state: State; tone: keyof typeof STATE_BADGES }) {
  return (
    <span
      data-state={state}
      data-done={tone === 'done' || undefined}
      title={`State: ${state}`}
      className={`ml-auto shrink-0 rounded-full px-1.5 text-[11px] leading-4 font-medium ${STATE_BADGES[tone]}`}
    >
      {state}
    </span>
  )
}

const DUE_TONES: Record<DueTone, { className: string; note: string }> = {
  overdue: { className: 'bg-red-100 text-red-800', note: ', overdue' },
  soon: { className: 'bg-amber-100 text-amber-800', note: ', due soon' },
  later: { className: 'bg-muted text-muted-foreground', note: '' },
  done: { className: 'bg-muted text-muted-foreground', note: '' },
}

/** A Work Item's due date as a small pill, red when overdue and amber when due within two days. */
function DueBadgeView({ due }: { due: DueBadge }) {
  const tone = DUE_TONES[due.tone]
  return (
    <span
      data-due={due.day}
      data-due-tone={due.tone}
      title={`Due ${formatDay(due.day, { weekday: 'long', month: 'long', day: 'numeric', year: 'numeric' })}${tone.note}`}
      className={`rounded-full px-1.5 text-[11px] leading-4 font-medium ${tone.className}`}
    >
      {formatDay(due.day, { month: 'short', day: 'numeric' })}
    </span>
  )
}

/** A Work Item on the Board: ID, title, type marker, due date, tags, its Repo's chosen Custom fields and, for Features and Epics, how many children are done. Its Parent is the box around it and its Repo the band. */
export function BoardWorkItemView({ entry, onOpen }: { entry: BoardWorkItem; onOpen: OpenWorkItem }) {
  const { item, children, due, fields } = entry
  const marker = TYPE_MARKERS[item.type]
  // As VS Code's Explorer: a click opens a Preview, a double-click or Enter opens for keeps.
  const open = (preview: boolean) => onOpen(item.path, { preview })
  // While selecting (Work Item 234), a click toggles the card instead of opening it.
  const selection = useSelectionOf()
  const selected = selection?.selection.paths.has(item.path) ?? false
  const label = `#${item.id} ${item.title}`
  const highlight = useHighlight(item.path)
  return (
    <li
      aria-label={label}
      data-path={item.path}
      data-selected={selected || undefined}
      {...highlight}
      tabIndex={0}
      draggable
      className={`group bg-background cursor-default rounded border px-2 py-1.5 select-none ${
        selected ? 'border-sky-500 ring-1 ring-sky-500' : 'border-border hover:border-foreground/30'
      }`}
      onClick={(event) => {
        if (selection?.click(item.path, event)) return
        if (event.detail === 1) open(true)
      }}
      onDoubleClick={(event) => {
        if (event.metaKey || event.shiftKey || (selection?.selected.length ?? 0) > 0) return
        open(false)
      }}
      onKeyDown={(event) => {
        if (event.target !== event.currentTarget) return
        if (event.key === 'Enter') open(false)
        if (event.key === ' ' && selection) {
          event.preventDefault()
          selection.toggle(item.path)
        }
      }}
    >
      <div className="flex items-center gap-1.5 text-xs">
        <SelectBox path={item.path} label={label} />
        <span className={`rounded px-1 font-medium ${marker.className}`} title={item.type}>
          {marker.label}
        </span>
        <span className="text-muted-foreground">#{item.id}</span>
        {children && (
          <span className="text-muted-foreground ml-auto">
            {children.done}/{children.total} done
          </span>
        )}
        <StageSlot pushed={!children} />
      </div>
      <div className="pt-0.5 break-words">{item.title}</div>
      {(due || item.tags.length > 0 || fields) && (
        <div className="flex flex-wrap items-center gap-1 pt-1">
          {due && <DueBadgeView due={due} />}
          <Tags tags={item.tags} />
          {fields && <CustomFieldPills fields={fields} />}
        </div>
      )}
    </li>
  )
}

/** Room on each card for phase two's workflow-stage icon (Epic 224): empty for now. */
function StageSlot({ pushed }: { pushed: boolean }) {
  return <span aria-hidden data-stage-slot className={`size-3.5 shrink-0 ${pushed ? 'ml-auto' : ''}`} />
}
