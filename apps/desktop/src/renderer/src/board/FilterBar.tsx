import type { ReactNode } from 'react'
import { WORK_ITEM_TYPES, type WorkItemType } from '../../../shared/workItems'
import { TYPE_MARKERS } from './markers'

/** What the filter bar narrows by: title text, type pills (none on meaning every type) and one Repo, or null for All Repos. */
export interface FilterBarValue {
  text: string
  types: WorkItemType[]
  repo: string | null
}

/** A text box, dropdown or button in a Board filter bar. */
export const FIELD = 'border-border bg-background rounded border px-2 py-0.5 outline-none'

/**
 * The one filter bar of a Board tab's three views (#202): a title box, the
 * Epic / Feature / Story / Bug pills that toggle together, and with several
 * Repos the Repo dropdown, in that order, then the view's own controls
 * (`children`: Active's Filter button; the Backlog's "Only done ⚠" and New
 * Work Item +). It sits in the same row under the Queue switch on every view.
 * The Backlog and the Archive filter rows with it; on Active the pills choose
 * the Board's levels (`boardLayout`).
 */
export function FilterBar({
  name,
  value,
  repos,
  nameOf,
  onChange,
  children,
}: {
  /** The view as the title box names it: "the Backlog", "Active". */
  name: string
  value: FilterBarValue
  /** The Repos to choose from; the dropdown shows only with several. `value.repo` is one of them or null (`boardRepo`). */
  repos: readonly string[]
  nameOf: (repo: string) => string
  onChange: (change: Partial<FilterBarValue>) => void
  children?: ReactNode
}) {
  return (
    <div role="toolbar" aria-label="Filters" className="flex flex-wrap items-center gap-3 px-3 py-2">
      <input
        type="search"
        aria-label={`Filter ${name} by title`}
        placeholder={`Filter ${name}`}
        className={`${FIELD} w-52`}
        value={value.text}
        onChange={(event) => onChange({ text: event.target.value })}
      />
      <div role="group" aria-label="Types" className="flex items-center gap-1 text-xs">
        {WORK_ITEM_TYPES.map((type) => {
          const on = value.types.includes(type)
          return (
            <button
              key={type}
              type="button"
              aria-pressed={on}
              title={type}
              className={`rounded-full border px-2 py-0.5 ${on ? 'border-foreground/50 bg-muted font-medium' : 'border-border text-muted-foreground hover:bg-muted/60'}`}
              onClick={() => onChange({ types: on ? value.types.filter((t) => t !== type) : [...value.types, type] })}
            >
              {TYPE_MARKERS[type].label}
            </button>
          )
        })}
      </div>
      {repos.length > 1 && (
        <select
          aria-label="Repo"
          className={`${FIELD} text-xs`}
          value={value.repo ?? '*'}
          onChange={(event) => onChange({ repo: event.target.value === '*' ? null : event.target.value })}
        >
          <option value="*">All Repos</option>
          {repos.map((repo) => (
            <option key={repo} value={repo}>
              {nameOf(repo)}
            </option>
          ))}
        </select>
      )}
      {children}
    </div>
  )
}
