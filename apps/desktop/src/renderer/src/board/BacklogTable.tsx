import { useState } from 'react'
import { newBacklogWorkItem } from '../../../shared/boardAdd'
import type { BoardSettingsByRepo } from '../../../shared/boardSettings'
import type { QueueRankMove } from '../../../shared/boardMoves'
import { backlogOutline, outlineMoves, tableRepos } from '../../../shared/queueTable'
import { stateBlock, statesFor, type CheckedWorkItem, type Queue, type State, type StateSources, type WorkItem, type WorkspaceState } from '../../../shared/workItems'
import type { SelectionAction } from '../selection/selection'
import { notifyWorkItemsChanged } from '../workItems/useWorkItems'
import { announceChanges } from '../workspaceChanges'
import { AddWorkItemForm } from './AddWorkItem'
import type { OpenWorkItem } from './BoardTab'
import { Tags } from './markers'
import { FilterBar } from './FilterBar'
import { customFieldTableColumns, QueueTable, rowId, useCollapsed, useTableFilter, type TableColumn } from './QueueTable'

/** Moves Work Items to a Queue (and with `state`, to that State), telling open tabs and the views what was written. */
async function setQueue(paths: string[], queue: Queue, state?: State): Promise<void> {
  announceChanges((await window.desktop.workItems.setQueue(paths, queue, state)).written)
}

/** Re-ranks rows one after another, so each lands below the one before it. */
async function rerank(moves: QueueRankMove[]): Promise<void> {
  const written = new Set<string>()
  try {
    for (const move of moves) for (const path of (await window.desktop.workItems.rank(move)).written) written.add(path)
  } finally {
    announceChanges([...written])
  }
}

/**
 * The Backlog (Work Item 235): every Work Item in the Backlog Queue as a
 * ranked outline (Work Item 240), each under its Parent, a Parent in another
 * Queue shown as a dimmed context row, the top level Repo by Repo; filtered by
 * title, type, Repo and "Only
 * done ⚠", which keep a match's ancestors as context. Rows are re-ranked among
 * their siblings by dragging or ⌥ + ↑ and ↓, go to Active through their "→ Active…" menu of
 * States, and a selection moves to Active or the Archive together. A done
 * Work Item is flagged with a light tint, an amber left edge and ⚠ <State>,
 * with Archive and Reopen on hover. The Repos' chosen Custom fields are
 * columns after Tags.
 */
export function BacklogTable({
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
  const [adding, setAdding] = useState(false)
  const outline = useCollapsed()
  const rows = backlogOutline(checked, filter, outline.collapsed)
  const repos = tableRepos(checked)
  const byRepo = repos.length > 1

  const statesOf = (item: WorkItem) => statesFor(states, item.repo, item.type)

  const columns: TableColumn[] = [
    // No Parent column: the outline's indent shows each Parent, and a context row a Parent's Queue.
    { header: 'State', className: 'w-36', cell: (row) => <StateCell item={row.item} states={statesOf(row.item)} /> },
    { header: 'Tags', cell: (row) => <Tags tags={row.item.tags} /> },
    ...customFieldTableColumns(filter.repo !== null ? [filter.repo] : repos, boards, states),
    { header: 'Rank', className: 'w-16 text-xs text-muted-foreground', cell: (row) => row.item.rank ?? '—' },
  ]

  const bulk: SelectionAction[] = [
    { label: 'Move to Active', run: (paths) => setQueue(paths, 'Active') },
    { label: 'Move to Archive', run: (paths) => setQueue(paths, 'Archive') },
  ]

  const toolbar = (
    <FilterBar name="the Backlog" value={filter} repos={repos} nameOf={nameOf} onChange={patch}>
      <label className="flex items-center gap-1 text-xs text-amber-900">
        <input type="checkbox" checked={filter.onlyDone} onChange={() => patch({ onlyDone: !filter.onlyDone })} />
        Only done ⚠
      </label>
      <div className="ml-auto flex min-w-0 items-center">
        {adding ? (
          <AddWorkItemForm
            types={['User Story', 'Bug', 'Issue', 'Feature', 'Epic']}
            label={filter.repo !== null && byRepo ? `Add Work Item to ${nameOf(filter.repo)}` : 'Add Work Item'}
            toNew={(type, title) => newBacklogWorkItem(type, title, filter.repo)}
            onClose={() => setAdding(false)}
          />
        ) : (
          <button type="button" className="text-muted-foreground hover:bg-muted hover:text-foreground rounded px-1.5 text-xs" onClick={() => setAdding(true)}>
            New Work Item +
          </button>
        )}
      </div>
    </FilterBar>
  )

  return (
    <QueueTable
      label="Backlog"
      toolbar={toolbar}
      rows={rows}
      columns={columns}
      idOf={rowId(repos, nameOf)}
      mark={(row) =>
        row.item.done
          ? { className: 'bg-amber-50/40 shadow-[inset_2px_0_0_var(--color-amber-300)] hover:bg-amber-50/70', data: { 'data-done-in-backlog': '' } }
          : null
      }
      actions={(row) => <ToActive item={row.item} states={statesOf(row.item)} blocked={stateBlock(states, row.item.repo, row.item.type)} />}
      bulk={bulk}
      rerank={{ plan: outlineMoves(rows), apply: rerank }}
      outline={outline}
      empty={unfiltered ? 'Nothing in the Backlog.' : 'Nothing in the Backlog matches.'}
      onOpen={onOpen}
    />
  )
}

/** The State; for a done one, ⚠ <State> with why, and Archive and Reopen on hover. */
function StateCell({ item, states }: { item: WorkItem; states: readonly WorkspaceState[] }) {
  if (!item.done) {
    return (
      <span data-state-cell className="bg-muted rounded-full px-1.5 text-[11px] leading-4 font-medium">
        {item.state}
      </span>
    )
  }
  const reopen = states.find((state) => !state.done)?.name
  return (
    <span
      data-state-cell
      className="inline-flex items-center gap-1.5 text-[11px] leading-5 font-medium text-amber-700"
      title={`${item.state} is a done State, but this Work Item is in the Backlog. Archive it, or reopen it if there's more to do.`}
    >
      <span className="whitespace-nowrap">⚠ {item.state}</span>
      <button
        type="button"
        className="hidden underline group-focus-within:inline group-hover:inline"
        onClick={(event) => {
          event.stopPropagation()
          void setQueue([item.path], 'Archive').catch((error: unknown) => console.error(error))
        }}
      >
        Archive
      </button>
      {reopen && (
        <button
          type="button"
          className="hidden underline group-focus-within:inline group-hover:inline"
          onClick={(event) => {
            event.stopPropagation()
            window.desktop.workItems.setState(item.path, reopen).then(
              () => {
                notifyWorkItemsChanged()
                announceChanges([item.path])
              },
              (error: unknown) => console.error(error),
            )
          }}
        >
          Reopen
        </button>
      )}
    </span>
  )
}

/** A row's way into Active: a menu of the States, so it lands in the Column meant, or keeps its State. */
function ToActive({ item, states, blocked }: { item: WorkItem; states: readonly WorkspaceState[]; blocked: string | null }) {
  return (
    <select
      aria-label="Move to Active"
      disabled={blocked !== null}
      title={blocked ?? undefined}
      value=""
      className="border-border bg-background rounded border px-1 text-xs opacity-0 group-hover:opacity-100 focus:opacity-100"
      onClick={(event) => event.stopPropagation()}
      onDoubleClick={(event) => event.stopPropagation()}
      onKeyDown={(event) => event.stopPropagation()}
      onChange={(event) => void setQueue([item.path], 'Active', event.target.value).catch((error: unknown) => console.error(error))}
    >
      <option value="" disabled>
        → Active…
      </option>
      {states.map((state) => (
        <option key={state.name} value={state.name}>
          {state.name}
          {state.name === item.state ? ' (keep)' : ''}
        </option>
      ))}
    </select>
  )
}
