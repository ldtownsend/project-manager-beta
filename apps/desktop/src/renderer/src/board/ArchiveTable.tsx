import type { BoardSettingsByRepo } from '../../../shared/boardSettings'
import { archiveMonth, archiveRows, parseStamp, tableRepos } from '../../../shared/queueTable'
import type { CheckedWorkItem, Queue, StateSources, WorkItem } from '../../../shared/workItems'
import type { SelectionAction } from '../selection/selection'
import { announceChanges } from '../workspaceChanges'
import type { OpenWorkItem } from './BoardTab'
import { Tags } from './markers'
import { FilterBar } from './FilterBar'
import { customFieldTableColumns, ParentCell, QueueTable, rowId, useTableFilter, type TableColumn, type TableSection } from './QueueTable'

/** Moves Work Items out of the Archive, keeping their State, telling open tabs and the views what was written. */
async function restore(paths: string[], queue: Queue): Promise<void> {
  announceChanges((await window.desktop.workItems.setQueue(paths, queue)).written)
}

/** A month heading: `2026-12` as "December 2026", in the user's locale. */
function monthSection(updated: string | undefined): TableSection {
  const key = archiveMonth(updated)
  if (key === '') return { key, label: 'No date' }
  const [year, month] = key.split('-').map(Number)
  return { key, label: new Date(year!, month! - 1, 1).toLocaleDateString(undefined, { month: 'long', year: 'numeric' }) }
}

/**
 * The Archive (Work Item 236): every Work Item in the Archive Queue as one
 * table, newest first by `updated` under month headings, filtered by title,
 * type and Repo. A Work Item
 * archived before it was done shows its State as it is. Restore on a row
 * sends it to the Backlog; a selection restores to the Backlog or to
 * Active, where each keeps its State and so lands in that State's Column.
 * The Repos' chosen Custom fields are columns after Tags.
 */
export function ArchiveTable({
  checked,
  repo,
  onRepo,
  states,
  boards,
  nameOf,
  onOpen,
}: {
  checked: readonly CheckedWorkItem[]
  /** The Board tab's one Repo (#202), shared with its other views; null for All Repos. */
  repo: string | null
  onRepo: (repo: string | null) => void
  states: StateSources
  /** Each Repo's Board settings, whose chosen Custom fields are columns (spec section 8). */
  boards: BoardSettingsByRepo
  nameOf: (repo: string) => string
  onOpen: OpenWorkItem
}) {
  const { filter, unfiltered, patch } = useTableFilter(repo, onRepo)
  const rows = archiveRows(checked, filter)
  const repos = tableRepos(checked)

  const columns: TableColumn[] = [
    { header: 'Parent', className: 'max-w-56 text-xs text-muted-foreground', cell: (row) => <ParentCell row={row} /> },
    { header: 'State', className: 'w-36', cell: (row) => <StateCell item={row.item} /> },
    { header: 'Tags', cell: (row) => <Tags tags={row.item.tags} /> },
    ...customFieldTableColumns(filter.repo !== null ? [filter.repo] : repos, boards, states),
    { header: 'Updated', className: 'w-24 text-xs text-muted-foreground whitespace-nowrap', cell: (row) => <UpdatedCell updated={row.item.updated} /> },
  ]

  const bulk: SelectionAction[] = [
    { label: 'Restore to Backlog', run: (paths) => restore(paths, 'Backlog') },
    { label: 'Restore to Active', run: (paths) => restore(paths, 'Active') },
  ]

  return (
    <QueueTable
      label="Archive"
      toolbar={<FilterBar name="the Archive" value={filter} repos={repos} nameOf={nameOf} onChange={patch} />}
      rows={rows}
      columns={columns}
      idOf={rowId(repos, nameOf)}
      actions={(row) => <RestoreButton item={row.item} />}
      bulk={bulk}
      section={(row) => monthSection(row.item.updated)}
      empty={unfiltered ? 'Nothing in the Archive.' : 'Nothing in the Archive matches.'}
      onOpen={onOpen}
    />
  )
}

/** The State as it is: a done one in green, one archived before it was done in grey, so "not done" shows. */
function StateCell({ item }: { item: WorkItem }) {
  return (
    <span
      data-state-cell
      data-done={item.done ? '' : undefined}
      title={item.done ? undefined : `${item.state} isn't a done State: this Work Item was archived before it was done.`}
      className={`rounded-full px-1.5 text-[11px] leading-4 font-medium ${item.done ? 'bg-green-100 text-green-800' : 'bg-muted'}`}
    >
      {item.state}
    </span>
  )
}

/** The day it was last updated, in the user's locale. */
function UpdatedCell({ updated }: { updated: string | undefined }) {
  const date = parseStamp(updated)
  if (!date) return <>—</>
  return <time dateTime={updated}>{date.toLocaleDateString(undefined, { day: 'numeric', month: 'short', year: 'numeric' })}</time>
}

/** A row's way out: back to the Backlog, in its State. */
function RestoreButton({ item }: { item: WorkItem }) {
  return (
    <button
      type="button"
      className="border-border rounded border px-1 text-xs opacity-0 group-focus-within:opacity-100 group-hover:opacity-100 focus:opacity-100"
      title="Send it back to the Backlog"
      onClick={(event) => {
        event.stopPropagation()
        void restore([item.path], 'Backlog').catch((error: unknown) => console.error(error))
      }}
      onDoubleClick={(event) => event.stopPropagation()}
    >
      Restore
    </button>
  )
}
