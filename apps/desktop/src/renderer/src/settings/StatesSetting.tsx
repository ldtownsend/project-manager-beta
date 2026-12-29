import { useEffect, useState } from 'react'
import { WORKSPACE_SETTINGS_FILE } from '../../../shared/api'
import { addStateIndex, heldInState, heldSentence, stateNameProblem } from '../../../shared/stateEdits'
import type { WorkspaceState, WorkspaceStates } from '../../../shared/workItems'
import { announceChanges, latestOnly, useWorkspaceChanges } from '../workspaceChanges'
import { useOwnWorkItemChanges, useStateSources, useWorkItems } from '../workItems/useWorkItems'

const button = 'border-border hover:bg-muted rounded border px-2 py-0.5'
const messageOf = (error: unknown) => (error instanceof Error ? error.message.replace(/^Error invoking remote method '[^']+': (Error: )?/, '') : String(error))
const workItems = (count: number) => (count === 1 ? '1 Work Item' : `${count} Work Items`)

/**
 * The Workspace's States and why its own list was set aside (Work Item 226),
 * kept current with `.project-manager.json`, so a hand edit or a `git pull`
 * shows at once. Null until first read.
 */
function useStatesSetting(): [WorkspaceStates | null, (states: WorkspaceState[]) => void, () => void] {
  const [read, setRead] = useState<WorkspaceStates | null>(null)
  const [refresh] = useState(() => latestOnly(() => window.desktop.workItems.states().then(setRead, () => {})))
  useEffect(() => {
    refresh()
    window.addEventListener('focus', refresh)
    return () => window.removeEventListener('focus', refresh)
  }, [refresh])
  useWorkspaceChanges((paths) => {
    if (paths.includes(WORKSPACE_SETTINGS_FILE)) refresh()
  })
  useOwnWorkItemChanges(refresh)
  return [read, (states) => setRead({ states, problem: null }), refresh]
}

/**
 * Settings › the Workspace › States (Work Item 228), as prototyped on #183:
 * the ordered list, reordered by dragging or ↑ and ↓ (the Active Board's
 * Column order), each row a name field, a done checkbox and how many Work
 * Items hold it. The file is the one source; every change is written through
 * the main process, which keeps the rules and rewrites the Work Items a rename
 * or a delete touches.
 */
export function StatesSetting() {
  const [read, showStates, refresh] = useStatesSetting()
  const items = useWorkItems()
  const sources = useStateSources()
  const [drafts, setDrafts] = useState<Record<number, string>>({})
  const [deleting, setDeleting] = useState<{ index: number; to: string } | null>(null)
  const [dragFrom, setDragFrom] = useState<number | null>(null)
  const [problem, setProblem] = useState<string | null>(null)
  if (!read) return null
  const { states } = read
  const held = (name: string) => heldInState(items ?? [], sources, name).length
  const doneCount = states.filter((s) => s.done).length

  /** Runs a write, then tells every view of the settings file and the Work Items it changed. */
  const attempt = (write: Promise<{ written: string[] } | void>) => {
    setProblem(null)
    write.then(
      (result) => {
        announceChanges([WORKSPACE_SETTINGS_FILE, ...(result?.written ?? [])])
        refresh()
      },
      (error: unknown) => {
        setProblem(messageOf(error))
        refresh()
      },
    )
  }
  /** A change to the list alone: shown at once, then written. */
  const save = (next: WorkspaceState[]) => {
    showStates(next)
    attempt(window.desktop.workItems.setStates(next))
  }
  const dropDraft = (index: number) => setDrafts(({ [index]: _, ...rest }) => rest)
  const commitRename = (index: number) => {
    const draft = drafts[index]
    if (draft === undefined) return
    const old = states[index]!.name
    const name = draft.trim()
    if (name === old) return dropDraft(index)
    if (stateNameProblem(states, index, name)) return
    dropDraft(index)
    showStates(states.map((s, j) => (j === index ? { ...s, name } : s)))
    attempt(window.desktop.workItems.renameState(old, name))
  }
  const move = (from: number, to: number) => {
    if (to < 0 || to >= states.length || from === to) return
    const next = [...states]
    const [moved] = next.splice(from, 1)
    next.splice(to, 0, moved!)
    setDrafts({})
    setDeleting(null)
    save(next)
  }
  const remove = (index: number, to?: string) => {
    setDeleting(null)
    showStates(states.filter((_, j) => j !== index))
    attempt(window.desktop.workItems.deleteState(states[index]!.name, to))
  }
  const add = () => {
    let name = 'New State'
    for (let k = 2; states.some((s) => s.name.toLowerCase() === name.toLowerCase()); k++) name = `New State ${k}`
    const at = addStateIndex(states)
    setDrafts({})
    setDeleting(null)
    save([...states.slice(0, at), { name, done: false }, ...states.slice(at)])
  }

  return (
    <>
      {read.problem && (
        <p role="status" className="text-destructive">
          {read.problem} A change here writes a new list.
        </p>
      )}
      <ol aria-label="States" className="border-border divide-border divide-y rounded border">
        {states.map((s, index) => {
          const draft = drafts[index]
          const nameProblem = draft !== undefined ? stateNameProblem(states, index, draft) : null
          const n = held(s.name)
          const lastDone = s.done && doneCount === 1
          const deleteBlocked = states.length === 1 ? 'There must be at least one State.' : lastDone ? 'At least one State must be done.' : null
          return (
            <li
              key={`${index}:${s.name}`}
              data-state={s.name}
              draggable={draft === undefined}
              onDragStart={(event) => {
                event.dataTransfer.effectAllowed = 'move'
                setDragFrom(index)
              }}
              onDragOver={(event) => {
                if (dragFrom !== null) event.preventDefault()
              }}
              onDrop={(event) => {
                event.preventDefault()
                if (dragFrom !== null) move(dragFrom, index)
                setDragFrom(null)
              }}
              onDragEnd={() => setDragFrom(null)}
              className="px-3 py-2"
            >
              <div className="flex items-center gap-3">
                <span className="text-muted-foreground cursor-grab select-none" title="Drag to reorder" aria-hidden>
                  ⠿
                </span>
                <span className="text-muted-foreground w-4 text-xs">{index + 1}</span>
                <input
                  aria-label={`Name of State ${index + 1}`}
                  aria-invalid={nameProblem ? true : undefined}
                  value={draft ?? s.name}
                  onChange={(event) => setDrafts({ ...drafts, [index]: event.target.value })}
                  onBlur={() => commitRename(index)}
                  onKeyDown={(event) => {
                    if (event.key === 'Enter') commitRename(index)
                    if (event.key === 'Escape') dropDraft(index)
                  }}
                  className={`bg-background w-44 rounded border px-2 py-0.5 ${nameProblem ? 'border-destructive' : 'border-border'}`}
                />
                <label className={`flex items-center gap-1 ${lastDone ? 'text-muted-foreground' : ''}`} title={lastDone ? 'At least one State must be done.' : undefined}>
                  <input
                    type="checkbox"
                    aria-label={`${s.name} is done`}
                    checked={s.done}
                    disabled={lastDone}
                    onChange={() => save(states.map((x, j) => (j === index ? { ...x, done: !x.done } : x)))}
                  />
                  done
                </label>
                <span className="text-muted-foreground text-xs">{n === 0 ? 'no Work Items' : workItems(n)}</span>
                <span className="ml-auto flex items-center gap-1">
                  <button type="button" aria-label={`Move ${s.name} up`} title="Move up" className="text-muted-foreground px-1 disabled:opacity-30" disabled={index === 0} onClick={() => move(index, index - 1)}>
                    ↑
                  </button>
                  <button
                    type="button"
                    aria-label={`Move ${s.name} down`}
                    title="Move down"
                    className="text-muted-foreground px-1 disabled:opacity-30"
                    disabled={index === states.length - 1}
                    onClick={() => move(index, index + 1)}
                  >
                    ↓
                  </button>
                  <button
                    type="button"
                    aria-label={`Delete ${s.name}`}
                    title={deleteBlocked ?? 'Delete'}
                    className="text-destructive px-1 disabled:opacity-30"
                    disabled={deleteBlocked !== null}
                    onClick={() => (n === 0 ? remove(index) : setDeleting({ index, to: states.find((_, j) => j !== index)!.name }))}
                  >
                    Delete
                  </button>
                </span>
              </div>
              {nameProblem && (
                <p role="alert" className="text-destructive pt-1 pl-12 text-xs">
                  {nameProblem}
                </p>
              )}
              {draft !== undefined && !nameProblem && draft.trim() !== s.name && n > 0 && (
                <p className="text-muted-foreground pt-1 pl-12 text-xs">
                  Renaming also changes the {n === 1 ? '1 Work Item' : `${n} Work Items`} in {s.name}. Press Enter to rename.
                </p>
              )}
              {deleting?.index === index && (
                <div role="group" aria-label={`Delete ${s.name}`} className="bg-muted/60 mt-2 ml-12 flex flex-wrap items-center gap-2 rounded px-2 py-1.5">
                  <label className="flex items-center gap-2">
                    {heldSentence(n, s.name)}. Move {n === 1 ? 'it' : 'them'} to
                    <select value={deleting.to} onChange={(event) => setDeleting({ index, to: event.target.value })} className="border-border bg-background rounded border px-1">
                      {states
                        .filter((_, j) => j !== index)
                        .map((x) => (
                          <option key={x.name} value={x.name}>
                            {x.name}
                            {x.done ? ' (done)' : ''}
                          </option>
                        ))}
                    </select>
                  </label>
                  <button type="button" className="bg-destructive rounded px-2 py-0.5 text-white" onClick={() => remove(index, deleting.to)}>
                    Delete {s.name} and move {n}
                  </button>
                  <button type="button" className="text-muted-foreground" onClick={() => setDeleting(null)}>
                    Cancel
                  </button>
                </div>
              )}
            </li>
          )
        })}
      </ol>
      <div>
        <button type="button" className={button} onClick={add}>
          Add State
        </button>
      </div>
      <p className="text-muted-foreground text-xs">
        A new State is added before the first done one.
      </p>
      {problem && (
        <p role="alert" className="text-destructive">
          {problem}
        </p>
      )}
    </>
  )
}
