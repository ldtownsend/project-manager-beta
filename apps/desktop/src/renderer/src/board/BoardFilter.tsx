import { useEffect, useRef, useState } from 'react'
import { activeFilters, boardTags, parentLevel, type BoardFilter as Filter, type BoardView } from '../../../shared/board'
import { parentChoices } from '../../../shared/boardAdd'
import { idFromFileName, workItemRepoOf, type CheckedWorkItem } from '../../../shared/workItems'
import { FIELD } from './FilterBar'

/**
 * Active's Filter button, after the shared filter bar's Repo dropdown (#202):
 * its menu narrows the Board by Parent (a Work Item of the innermost box
 * level the pills draw; with several Repos, `repos`, labelled by `nameOf`)
 * and by tags. The button shows how many of those are on. The title, types
 * and Repo are the bar's. No swimlanes.
 */
export function BoardFilter({
  view,
  checked,
  repos,
  nameOf,
  onChange,
}: {
  view: BoardView
  checked: readonly CheckedWorkItem[]
  repos: readonly string[]
  nameOf: (repo: string) => string
  onChange: (filter: Filter) => void
}) {
  const [open, setOpen] = useState(false)
  const box = useRef<HTMLDivElement>(null)
  const active = activeFilters(view.filter)

  // Closes on a click outside, Escape, or the window losing focus, as the Board's other menus do.
  useEffect(() => {
    if (!open) return
    const onPointerDown = (event: PointerEvent) => {
      if (!box.current?.contains(event.target as Node)) setOpen(false)
    }
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') setOpen(false)
    }
    const close = () => setOpen(false)
    window.addEventListener('pointerdown', onPointerDown)
    window.addEventListener('keydown', onKeyDown)
    window.addEventListener('blur', close)
    return () => {
      window.removeEventListener('pointerdown', onPointerDown)
      window.removeEventListener('keydown', onKeyDown)
      window.removeEventListener('blur', close)
    }
  }, [open])

  return (
    <div className="flex min-w-0 items-center gap-2">
      <div ref={box} className="relative">
        <button
          type="button"
          aria-haspopup="dialog"
          aria-expanded={open}
          className={`${FIELD} hover:bg-muted/60 flex items-center gap-1.5 ${active > 0 ? 'font-medium' : ''}`}
          onClick={() => setOpen((was) => !was)}
        >
          <FilterIcon />
          Filter
          {active > 0 && (
            <span aria-label={`${active} on`} className="bg-foreground text-background rounded-full px-1.5 text-xs leading-4">
              {active}
            </span>
          )}
        </button>
        {open && <FilterMenu view={view} checked={checked} repos={repos} nameOf={nameOf} onChange={onChange} />}
      </div>
    </div>
  )
}

function FilterMenu({
  view,
  checked,
  repos,
  nameOf,
  onChange,
}: {
  view: BoardView
  checked: readonly CheckedWorkItem[]
  repos: readonly string[]
  nameOf: (repo: string) => string
  onChange: (filter: Filter) => void
}) {
  const { filter } = view
  const parents = parentChoices(checked, view.types, view.repo)
  // With several Repos, a Parent's label names its Repo, since IDs repeat across Repos.
  const parentLabel = (repo: string, id: number | null, title?: string) =>
    `${repos.length > 1 ? `${nameOf(repo)} ` : ''}#${id ?? '?'}${title !== undefined ? ` ${title}` : ''}`
  const tags = boardTags(checked, view.types)
  const chosenTags = filter.tags ?? []

  const toggle = <T,>(list: T[], value: T) => (list.includes(value) ? list.filter((v) => v !== value) : [...list, value])
  // A Parent renamed since it was chosen keeps its Repo and ID, so it is still found by them.
  const selectedParent =
    filter.parent === undefined
      ? undefined
      : (parents.find((item) => item.repo === workItemRepoOf(filter.parent!) && item.id === idFromFileName(filter.parent!))?.path ?? filter.parent)
  const setTags = (next: string[]) => {
    const { tags: _, ...rest } = filter
    onChange(next.length > 0 ? { ...rest, tags: next } : rest)
  }

  return (
    <div
      role="dialog"
      aria-label="Filter"
      className="border-border bg-background absolute top-full left-0 z-20 mt-1 flex w-64 flex-col gap-3 rounded border p-3 text-sm shadow-lg"
    >
      {parentLevel(view.types) !== null && (
        <label className="flex flex-col gap-1">
          <span className="text-muted-foreground text-xs font-semibold tracking-wide uppercase">Parent</span>
          <select
            aria-label="Parent"
            className={`${FIELD} w-full`}
            value={selectedParent ?? ''}
            onChange={(event) => {
              const { parent: _, ...rest } = filter
              onChange(event.target.value === '' ? rest : { ...rest, parent: event.target.value })
            }}
          >
            <option value="">Any Parent</option>
            {parents.map((item) => (
              <option key={item.path} value={item.path}>
                {parentLabel(item.repo, item.id, item.title)}
              </option>
            ))}
            {filter.parent !== undefined && !parents.some((item) => item.path === selectedParent) && (
              <option value={filter.parent}>{parentLabel(workItemRepoOf(filter.parent) ?? '', idFromFileName(filter.parent))}</option>
            )}
          </select>
        </label>
      )}
      <fieldset className="flex flex-col gap-1">
        <legend className="text-muted-foreground pb-1 text-xs font-semibold tracking-wide uppercase">Tags</legend>
        {tags.length === 0 && chosenTags.length === 0 && <p className="text-muted-foreground">No tags on these cards.</p>}
        <div className="flex max-h-48 flex-col gap-1 overflow-y-auto">
          {/* A chosen tag no Work Item carries any more stays listed, so it can be turned off. */}
          {[...tags, ...chosenTags.filter((tag) => !tags.includes(tag))].map((tag) => (
            <label key={tag} className="flex items-center gap-2">
              <input type="checkbox" checked={chosenTags.includes(tag)} onChange={() => setTags(toggle(chosenTags, tag))} />
              <span className="truncate">{tag}</span>
            </label>
          ))}
        </div>
      </fieldset>
      {activeFilters(filter) > 0 && (
        <button
          type="button"
          className="text-muted-foreground hover:text-foreground self-start text-xs underline"
          onClick={() => onChange({ text: filter.text })}
        >
          Clear filters
        </button>
      )}
    </div>
  )
}

function FilterIcon() {
  return (
    <svg aria-hidden width="12" height="12" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round">
      <path d="M2 3.5h12M4.5 8h7M7 12.5h2" />
    </svg>
  )
}
