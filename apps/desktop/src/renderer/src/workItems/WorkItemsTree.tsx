import { useState } from 'react'
import { workItemKey, type CheckedWorkItem } from '../../../shared/workItems'
import { WorkItemTypeIcon } from './WorkItemTypeIcon'
import type { OpenItem } from '../FilesSection'
import { ITEM_DRAG_TYPE, newBoardItem, WORK_ITEM_DRAG_TYPE, type FileItem } from '../shell/items'
import { useWorkItemsState, workItemLabel } from './useWorkItems'
import { opensToSide } from '../platform'
import { groupByRepo, repoName, type RepoGroup } from './repos'
import { useWorkspaceName } from '../shell/workspaceName'

/** The paths of the folded Work Items, kept by the tree so a fold outlasts its Parent's. */
interface Folds {
  folded: ReadonlySet<string>
  setFolded: (path: string, folded: boolean) => void
}

interface Branch {
  checked: CheckedWorkItem
  children: Branch[]
}

/**
 * Arranges Work Items by Parent: each Epic over its Features and Issues, each
 * Feature over its User Stories, Bugs and Issues. Invalid files have no trusted Parent, so they sit
 * at the top level, as does anything whose Parent isn't there.
 */
function byParent(items: CheckedWorkItem[]): Branch[] {
  const branches = new Map<string, Branch>()
  for (const checked of items) if (checked.status === 'valid') branches.set(workItemKey(checked.repo, checked.item.id), { checked, children: [] })
  const roots: Branch[] = []
  for (const checked of items) {
    const branch = checked.status === 'valid' ? branches.get(workItemKey(checked.repo, checked.item.id))! : { checked, children: [] }
    const parent =
      checked.status === 'valid' && checked.item.parent !== undefined ? branches.get(workItemKey(checked.repo, checked.item.parent)) : undefined
    ;(parent ? parent.children : roots).push(branch)
  }
  return roots
}

/**
 * The Work Items view of the Activity bar: the Board, then a tree by Parent, each
 * file labelled `#42 Title`. When Repos hold Work Items, the tree is grouped by
 * Repo first, the home repo first under the Workspace's name (Work Item 131).
 */
export function WorkItemsTree({ onOpen }: { onOpen: OpenItem }) {
  const { items: loaded, error } = useWorkItemsState()
  const items = loaded ?? []
  const groups = groupByRepo(items)
  const [folded, setFoldedPaths] = useState<ReadonlySet<string>>(new Set())
  const folds: Folds = {
    folded,
    setFolded: (path, fold) =>
      setFoldedPaths((current) => {
        const next = new Set(current)
        if (fold) next.add(path)
        else next.delete(path)
        return next
      }),
  }
  // Goes to the Board tab used last, or opens one (see openItem).
  const openBoard = (event: React.MouseEvent | React.KeyboardEvent) => onOpen(newBoardItem(), { toSide: opensToSide(event) })
  return (
    <section aria-labelledby="work-items-heading" className="pt-2">
      <h3 id="work-items-heading" className="text-muted-foreground px-3 pb-1 text-xs font-semibold">
        Work Items
      </h3>
      <ul role="tree" aria-label="Work Items">
        <li
          role="treeitem"
          aria-label="Board"
          data-kind="board"
          tabIndex={0}
          className="hover:bg-muted flex cursor-default gap-1.5 py-0.5 pr-2 pl-3 select-none"
          onClick={openBoard}
          onKeyDown={(event) => {
            if (event.key === 'Enter') openBoard(event)
          }}
        >
          <span aria-hidden className="text-muted-foreground w-3 text-center">
            ▦
          </span>
          <span className="truncate">Board</span>
        </li>
        {!error &&
          (groups
            ? groups.map((group) => <RepoNode key={group.repo} group={group} folds={folds} onOpen={onOpen} />)
            : byParent(items).map((branch) => <WorkItemNode key={branch.checked.path} branch={branch} depth={0} folds={folds} onOpen={onOpen} />))}
      </ul>
      {error && (
        <p role="alert" className="text-destructive px-3 py-1 text-xs">
          {error}
        </p>
      )}
    </section>
  )
}

/** One Repo's Work Items, by Parent, under its name; a click or Enter folds it. */
function RepoNode({ group, folds, onOpen }: { group: RepoGroup; folds: Folds; onOpen: OpenItem }) {
  const name = repoName(group.repo, useWorkspaceName())
  const [expanded, setExpanded] = useState(true)
  return (
    <li
      role="treeitem"
      aria-label={name}
      aria-expanded={expanded}
      data-kind="repo"
      tabIndex={0}
      onKeyDown={(event) => {
        if (event.key === 'Enter' && event.target === event.currentTarget) setExpanded(!expanded)
      }}
    >
      <div
        className="hover:bg-muted text-muted-foreground flex cursor-default gap-1.5 py-0.5 pr-2 pl-3 font-medium select-none"
        onClick={() => setExpanded(!expanded)}
      >
        <span aria-hidden className="w-3 text-center">
          {expanded ? '▾' : '▸'}
        </span>
        <span className="truncate">{name}</span>
      </div>
      {expanded && (
        <ul role="group">
          {byParent(group.items).map((branch) => (
            <WorkItemNode key={branch.checked.path} branch={branch} depth={1} folds={folds} onOpen={onOpen} />
          ))}
        </ul>
      )}
    </li>
  )
}

/**
 * One Work Item and, folded under it, its children. A click opens it, as do
 * Enter and a double-click; the chevron, Left and Right fold an Epic or Feature
 * (Work Item 140).
 */
function WorkItemNode({ branch, depth, folds, onOpen }: { branch: Branch; depth: number; folds: Folds; onOpen: OpenItem }) {
  const { checked, children } = branch
  const item: FileItem = { kind: 'workItem', path: checked.path }
  const label = workItemLabel(checked)
  const hasChildren = children.length > 0
  const expanded = !folds.folded.has(checked.path)
  const setExpanded = (expand: boolean) => folds.setFolded(checked.path, !expand)
  // As VS Code's Explorer: a click opens a Preview tab, a double-click or Enter opens for keeps.
  const open = (event: React.MouseEvent | React.KeyboardEvent, preview: boolean) => {
    event.stopPropagation()
    onOpen(item, { toSide: opensToSide(event), preview })
  }
  return (
    <li
      role="treeitem"
      aria-label={label}
      aria-expanded={hasChildren ? expanded : undefined}
      data-kind="workItem"
      tabIndex={0}
      onKeyDown={(event) => {
        if (event.target !== event.currentTarget) return
        if (event.key === 'Enter') open(event, false)
        else if (hasChildren && event.key === 'ArrowLeft') setExpanded(false)
        else if (hasChildren && event.key === 'ArrowRight') setExpanded(true)
      }}
    >
      <div
        draggable
        className="hover:bg-muted flex cursor-default items-center gap-1.5 py-0.5 pr-2 select-none"
        style={{ paddingLeft: `${0.75 + depth * 0.9}rem` }}
        onClick={(event) => {
          if (event.detail === 1) open(event, true)
        }}
        onDoubleClick={(event) => open(event, false)}
        onDragStart={(event) => {
          event.dataTransfer.setData(ITEM_DRAG_TYPE, JSON.stringify(item))
          event.dataTransfer.setData(WORK_ITEM_DRAG_TYPE, item.path)
          event.dataTransfer.effectAllowed = 'move'
        }}
      >
        <span
          aria-hidden
          data-chevron={hasChildren || undefined}
          className="text-muted-foreground w-3 shrink-0 text-center"
          onClick={(event) => {
            if (!hasChildren) return
            event.stopPropagation()
            setExpanded(!expanded)
          }}
          onDoubleClick={(event) => {
            if (hasChildren) event.stopPropagation()
          }}
        >
          {hasChildren ? (expanded ? '▾' : '▸') : ''}
        </span>
        {checked.status === 'valid' && <WorkItemTypeIcon type={checked.item.type} />}
        <span className="truncate">{label}</span>
      </div>
      {hasChildren && expanded && (
        <ul role="group">
          {children.map((child) => (
            <WorkItemNode key={child.checked.path} branch={child} depth={depth + 1} folds={folds} onOpen={onOpen} />
          ))}
        </ul>
      )}
    </li>
  )
}
