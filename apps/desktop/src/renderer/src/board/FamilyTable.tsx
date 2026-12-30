import type { BoardSettingsByRepo } from '../../../shared/boardSettings'
import { familyOutline, tableRepos } from '../../../shared/queueTable'
import { idFromFileName, type CheckedWorkItem, type Queue, type StateSources, type WorkItem } from '../../../shared/workItems'
import type { OpenWorkItem } from './BoardTab'
import { customFieldTableColumns, QueueTable, rowId, useCollapsed, type TableColumn } from './QueueTable'

/** Each Queue's label in the family view, so the Backlog, Active and the Archive tell apart at a glance. */
const QUEUE_LABELS: Record<Queue, string> = {
  Backlog: 'border-dashed',
  Active: 'border-sky-300 bg-sky-50 text-sky-900',
  Archive: 'bg-muted text-muted-foreground',
}

/**
 * The family view (#202, Work Item 247): the Epic or Feature at `root` and
 * every descendant, whatever their Queue, as an outline in rank order, each
 * row with its Queue and State and a done one marked ✓. The header names the
 * root with how many descendants are done, and its × (`onClose`) goes back to
 * the view the tab came from. No filter narrows it, and there is no selecting
 * or re-ranking here. A root that is gone or no longer an Epic or Feature is
 * said so, with the ×. Its Repo's chosen Custom fields are columns after State.
 */
export function FamilyTable({
  checked,
  root,
  states,
  boards,
  nameOf,
  onOpen,
  onClose,
}: {
  checked: readonly CheckedWorkItem[]
  root: string
  states: StateSources
  /** Each Repo's Board settings, whose chosen Custom fields are columns (spec section 8). */
  boards: BoardSettingsByRepo
  nameOf: (repo: string) => string
  onOpen: OpenWorkItem
  onClose: () => void
}) {
  const outline = useCollapsed()
  const family = familyOutline(checked, root, outline.collapsed)
  const close = (
    <button
      type="button"
      aria-label="Close the family view"
      title="Back to the view before"
      className="text-muted-foreground hover:bg-muted hover:text-foreground ml-auto rounded px-1.5"
      onClick={onClose}
    >
      ×
    </button>
  )

  if (family.status !== 'shown') {
    const id = idFromFileName(root)
    const why = family.status === 'missing' ? 'the Work Item is gone' : 'it isn’t a valid Epic or Feature'
    return (
      <div role="status" data-family={root} className="border-border flex items-center gap-2 border-b px-3 py-2">
        <span>
          {id === null ? 'This' : `#${id}’s`} family can’t be shown: {why}.
        </span>
        {close}
      </div>
    )
  }

  const label = `#${family.root.id} ${family.root.title}`
  const columns: TableColumn[] = [
    { header: 'Queue', className: 'w-24', cell: (row) => <QueueCell queue={row.item.queue} /> },
    { header: 'State', className: 'w-36', cell: (row) => <StateCell item={row.item} /> },
    // A family is one Repo's: a Parent is looked up in its own.
    ...customFieldTableColumns([family.root.repo], boards, states),
  ]
  const toolbar = (
    <div data-family={root} className="border-border flex items-center gap-3 border-b px-3 py-2">
      <h3 className="min-w-0 truncate font-semibold" title={label}>
        Family of {label}
      </h3>
      <span data-family-progress className="text-muted-foreground shrink-0 text-xs">
        {family.done}/{family.total} done
      </span>
      {close}
    </div>
  )

  return (
    <QueueTable
      label="Family"
      toolbar={toolbar}
      rows={family.rows}
      columns={columns}
      idOf={rowId(tableRepos(checked), nameOf)}
      mark={(row) => (row.item.done ? { className: 'text-muted-foreground hover:bg-muted/60', data: { 'data-done': '' } } : null)}
      bulk={[]}
      selectable={false}
      outline={outline}
      empty=""
      onOpen={onOpen}
    />
  )
}

function QueueCell({ queue }: { queue: Queue }) {
  return (
    <span data-queue-cell={queue} className={`rounded border px-1 text-[11px] leading-4 ${QUEUE_LABELS[queue]}`}>
      {queue}
    </span>
  )
}

/** The State, green with ✓ when it is a done one. */
function StateCell({ item }: { item: WorkItem }) {
  return (
    <span
      data-state-cell
      data-done={item.done ? '' : undefined}
      className={`rounded-full px-1.5 text-[11px] leading-4 font-medium ${item.done ? 'bg-green-100 text-green-800' : 'bg-muted'}`}
    >
      {item.done && '✓ '}
      {item.state}
    </span>
  )
}
