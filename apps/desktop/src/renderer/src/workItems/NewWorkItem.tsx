import { useState, type Ref } from 'react'
import { MAX_TITLE_LENGTH, PARENT_TYPES, parentChoices, stateBlock, WORK_ITEM_TYPES, type WorkItemType } from '../../../shared/workItems'
import type { OpenableItem } from '../shell/items'
import { useRepos } from '../shell/repoStore'
import { repoName, repoOfTab } from './repos'
import { useWorkspaceName } from '../shell/workspaceName'
import { notifyWorkItemsChanged, useStateSources, useWorkItems, workItemLabel } from './useWorkItems'
import { KindMark } from '../shell/marks'

const field = 'border-border bg-background rounded border px-2 py-1 outline-none'

/**
 * New Work Item on the New tab page: a type, an optional Parent of the type
 * the rules allow, and a title. The app picks the ID and file name. In a
 * Workspace with Repos it also asks which Repo, starting from the Repo of
 * `activeTab`, the tab used last (its file, or a Chat's or Terminal's cwd),
 * and offers only that Repo's Parents (Work Item 131).
 */
export function NewWorkItem({
  className,
  label = 'New Work Item',
  buttonRef,
  activeTab,
  onCreated,
}: {
  className: string
  /** The button's text; the New tab page says just "Work Item" (Work Item 176). */
  label?: string
  buttonRef?: Ref<HTMLButtonElement>
  activeTab?: () => OpenableItem | undefined
  onCreated: (path: string) => void
}) {
  const [from, setFrom] = useState<{ item: OpenableItem | undefined } | null>(null)
  if (!from) {
    return (
      <button ref={buttonRef} type="button" className={className} onClick={() => setFrom({ item: activeTab?.() })}>
        <KindMark kind="workItem" />
        {label}
      </button>
    )
  }
  return <NewWorkItemForm from={from.item} onCreated={onCreated} onCancel={() => setFrom(null)} />
}

function NewWorkItemForm({
  from,
  onCreated,
  onCancel,
}: {
  from: OpenableItem | undefined
  onCreated: (path: string) => void
  onCancel: () => void
}) {
  const items = useWorkItems() ?? []
  const repos = useRepos()
  const workspaceName = useWorkspaceName()
  const [repo, setRepo] = useState(() => repoOfTab(from, repos))
  const [type, setType] = useState<WorkItemType>('User Story')
  const [parent, setParent] = useState('')
  const [title, setTitle] = useState('')
  const [error, setError] = useState<string | null>(null)
  const hasParent = PARENT_TYPES[type].length > 0
  // A Parent is always in the same Repo.
  const parents = parentChoices(items, type, repo)
  const blocked = stateBlock(useStateSources(), repo, type)

  return (
    <form
      aria-label="New Work Item"
      className="space-y-1 px-2 py-1"
      onSubmit={(event) => {
        event.preventDefault()
        if (blocked) return
        const parentId = hasParent && parent ? Number(parent) : undefined
        window.desktop.workItems.create({ type, title, ...(parentId ? { parent: parentId } : {}), ...(repo ? { repo } : {}) }).then(
          ({ path }) => {
            notifyWorkItemsChanged()
            onCreated(path)
          },
          (reason: unknown) => setError(reason instanceof Error ? reason.message : String(reason)),
        )
      }}
      onKeyDown={(event) => {
        if (event.key === 'Escape') onCancel()
      }}
    >
      <div className="flex gap-2">
        {repos.length > 0 && (
          <select
            aria-label="Repo"
            className={field}
            value={repo}
            onChange={(event) => {
              setRepo(event.target.value)
              setParent('')
            }}
          >
            {['', ...repos.map((r) => r.path)].map((path) => (
              <option key={path} value={path}>
                {repoName(path, workspaceName)}
              </option>
            ))}
          </select>
        )}
        <select
          aria-label="Type"
          className={field}
          value={type}
          onChange={(event) => {
            setType(event.target.value as WorkItemType)
            setParent('')
          }}
        >
          {WORK_ITEM_TYPES.map((t) => (
            <option key={t}>{t}</option>
          ))}
        </select>
        {hasParent && (
          <select aria-label="Parent" className={`${field} min-w-0 flex-1`} value={parent} onChange={(event) => setParent(event.target.value)}>
            <option value="">No Parent</option>
            {parents.map((item) => (
              <option key={item.path} value={item.id}>
                {workItemLabel({ status: 'valid', path: item.path, repo: item.repo, item })}
              </option>
            ))}
          </select>
        )}
      </div>
      <input
        aria-label="Work Item title"
        placeholder="Title"
        autoFocus
        required
        maxLength={MAX_TITLE_LENGTH}
        className={`${field} w-full`}
        value={title}
        onChange={(event) => setTitle(event.target.value)}
      />
      {blocked && (
        <p role="status" className="text-muted-foreground pt-1">
          {blocked}
        </p>
      )}
      {error && (
        <p role="alert" className="text-destructive pt-1">
          Couldn't create the Work Item: {error}
        </p>
      )}
    </form>
  )
}
