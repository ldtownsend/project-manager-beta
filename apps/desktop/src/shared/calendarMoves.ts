// Putting a Work Item on a day of the Calendar (Work Item 47), as a pure plan
// of frontmatter edits: the main process applies them with `setFields`, so
// only the key named changes. Kept apart from the Calendar's arrangement
// (calendar.ts), as the Board's moves are from the Board.

import { splitScheduled, type Day, type EntryKind } from './calendar'

/** The date fields a drop sets; `null` clears one. */
export interface WorkItemDate {
  due?: string | null
  scheduled?: string | null
}

/** The drag type a Calendar chip adds to the Work Item's path: its entry key, `due:<id>` or `scheduled:<id>`. */
export const CALENDAR_ENTRY_DRAG_TYPE = 'application/x-pm-calendar-entry'

/**
 * What a drop on `day` sets. A chip dragged from another day keeps its own
 * kind and, for a scheduled entry, its time; anything else (the Board, the
 * Explorer) sets `due`, or `scheduled` with ⌥ held. A drop on an hour of the
 * day view (`time`, Work Item 210) sets `scheduled` to that day and time,
 * whatever was dragged.
 */
export function planDateSet(day: Day, drop: { entry?: string; alt?: boolean; scheduled?: string; time?: string }): WorkItemDate {
  if (drop.time) return { scheduled: `${day}T${drop.time}` }
  const kind: EntryKind = drop.entry?.startsWith('scheduled:') ? 'scheduled' : drop.entry?.startsWith('due:') ? 'due' : drop.alt ? 'scheduled' : 'due'
  if (kind === 'due') return { due: day }
  const time = drop.entry && drop.scheduled ? splitScheduled(drop.scheduled).time : undefined
  return { scheduled: time ? `${day}T${time}` : day }
}
