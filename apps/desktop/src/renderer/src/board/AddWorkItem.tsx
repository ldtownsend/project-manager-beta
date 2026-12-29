import { useState } from 'react'
import type { BoardView } from '../../../shared/board'
import { addableTypes, addParents, newBoardWorkItem } from '../../../shared/boardAdd'
import type { NewWorkItem } from '../../../shared/api'
import { MAX_TITLE_LENGTH, stateBlock, type CheckedWorkItem, type WorkItem, type WorkItemType } from '../../../shared/workItems'
import { notifyWorkItemsChanged, useStateSources } from '../workItems/useWorkItems'

/**
 * The "new work-item +" at the top of a Repo's band, opening an inline title
 * field. The type is the one the cards show (with the Stories level's cards, a
 * User Story with a toggle for Bug and Issue) and the Parent comes from its Parent filter. Enter creates the
 * Work Item and clears the field for the next; Escape closes it. The band's
 * Repo (`repo`) is where it goes; on a Board over several Repos the button is
 * named for it (`repoName`); a filtered Parent's Repo wins (see
 * `newBoardWorkItem`). With User Stories straight in Epic boxes and the
 * Parent filter on an Epic, it asks which of the Epic's Features to add under
 * (`addParents`), so the new one shows where it was added (#202).
 */
export function AddWorkItem({
  view,
  checked,
  repo,
  repoName,
}: {
  view: BoardView
  checked: readonly CheckedWorkItem[]
  repo?: string
  repoName?: string
}) {
  const [open, setOpen] = useState(false)
  const label = repoName !== undefined ? `Add Work Item to ${repoName}` : 'Add Work Item'
  if (!open) {
    return (
      <button
        type="button"
        aria-label={label}
        title={label}
        className="text-muted-foreground hover:bg-muted hover:text-foreground rounded px-1.5 text-left text-xs"
        onClick={() => setOpen(true)}
      >
        new work-item +
      </button>
    )
  }
  return (
    <AddWorkItemForm
      key={view.types.join()}
      types={addableTypes(view.types)}
      label={label}
      parentsOf={(type) => addParents(checked, view, type)}
      toNew={(type, title, under) => newBoardWorkItem(view, type, title, repo, under)}
      onClose={() => setOpen(false)}
    />
  )
}

/**
 * The inline title field the Board's + and the Backlog's New Work Item +
 * open: a type toggle when `types` offers more than one (the first the
 * default), a Parent picker when `parentsOf` offers Parents for the type (the
 * first the default; with none offered, a note instead, and Enter adds
 * nothing), and `toNew` saying what Enter creates. Enter adds nothing either,
 * and a note says why, for a type whose States aren't there (`stateBlock`).
 */
export function AddWorkItemForm({
  types,
  label,
  parentsOf,
  toNew,
  onClose,
}: {
  types: readonly WorkItemType[]
  label: string
  parentsOf?: (type: WorkItemType) => readonly WorkItem[] | null
  toNew: (type: WorkItemType, title: string, under?: WorkItem) => NewWorkItem
  onClose: () => void
}) {
  const [type, setType] = useState<WorkItemType>(types[0]!)
  const [title, setTitle] = useState('')
  const [error, setError] = useState<string | null>(null)
  const parents = parentsOf?.(type) ?? null
  const [chosen, setChosen] = useState<string | null>(null)
  const under = parents?.find((item) => item.path === chosen) ?? parents?.[0]
  const blocked = stateBlock(useStateSources(), toNew(type, title, under).repo ?? '', type)

  return (
    <form
      aria-label={label}
      className="flex min-w-0 flex-1 items-center gap-2"
      onSubmit={(event) => {
        event.preventDefault()
        if (title.trim() === '' || blocked || (parents !== null && !under)) return
        setError(null)
        window.desktop.workItems.create(toNew(type, title, under)).then(
          () => {
            setTitle('')
            notifyWorkItemsChanged()
          },
          (reason: unknown) => setError(reason instanceof Error ? reason.message : String(reason)),
        )
      }}
      onKeyDown={(event) => {
        if (event.key === 'Escape') onClose()
      }}
    >
      {types.length > 1 && (
        <div role="radiogroup" aria-label="Type" className="border-border flex w-fit overflow-hidden rounded border text-xs">
          {types.map((option) => (
            <button
              key={option}
              type="button"
              role="radio"
              aria-checked={option === type}
              className={`px-2 py-0.5 ${option === type ? 'bg-muted font-medium' : 'hover:bg-muted/60'}`}
              onClick={() => setType(option)}
            >
              {option}
            </button>
          ))}
        </div>
      )}
      {parents !== null && parents.length > 0 && (
        <select
          aria-label="Parent of the new Work Item"
          className="border-border bg-background max-w-48 rounded border px-1 py-0.5 text-xs"
          value={under?.path}
          onChange={(event) => setChosen(event.target.value)}
        >
          {parents.map((item) => (
            <option key={item.path} value={item.path}>
              #{item.id} {item.title}
            </option>
          ))}
        </select>
      )}
      {parents !== null && parents.length === 0 && (
        <p role="status" className="text-muted-foreground text-xs">
          This Epic has no Features to add a {type} under.
        </p>
      )}
      <input
        aria-label="New Work Item title"
        placeholder={`New ${type}`}
        autoFocus
        maxLength={MAX_TITLE_LENGTH}
        className="border-border bg-background w-72 max-w-full rounded border px-2 py-0.5 outline-none"
        value={title}
        onChange={(event) => setTitle(event.target.value)}
        onBlur={(event) => {
          // Leaving an empty field closes it; clicking the type toggle doesn't.
          if (title.trim() === '' && !event.currentTarget.form?.contains(event.relatedTarget)) onClose()
        }}
      />
      {blocked && (
        <p role="status" className="text-muted-foreground text-xs">
          {blocked}
        </p>
      )}
      {error && (
        <p role="alert" className="text-destructive text-xs">
          Couldn't add the Work Item: {error}
        </p>
      )}
    </form>
  )
}
