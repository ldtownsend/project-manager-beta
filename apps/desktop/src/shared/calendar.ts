// The Calendar as pure functions over checked Work Items (Work Item 46): which
// days are on screen, which Work Items land on each by their `due` and
// `scheduled` dates, and which are overdue. No UI here, so the Calendar tab
// and its tests share one model, as the Board does with `board.ts`.

import type { AccountStatus, CalendarAccount, ExternalEvent } from './calendarAccounts'
import { WORK_ITEM_TYPES, type CheckedWorkItem, type WorkItem, type WorkItemType } from './workItems'

export const CALENDAR_MODES = ['month', 'week', 'day', 'agenda'] as const
export type CalendarMode = (typeof CALENDAR_MODES)[number]

/** One Calendar tab's view, saved in its panel params so each tab keeps its own across restarts. */
export interface CalendarView {
  mode: CalendarMode
  /** Work Item types switched off in the legend. */
  typesOff: WorkItemType[]
  /** Calendar accounts switched off in the legend, by ID (Work Item 50). */
  accountsOff: string[]
}

export const DEFAULT_CALENDAR_VIEW: CalendarView = { mode: 'month', typesOff: [], accountsOff: [] }

/** A saved view with its defaults filled in, dropping anything that isn't a known mode or type. */
export function calendarView(saved?: Partial<CalendarView>): CalendarView {
  const mode = saved?.mode && CALENDAR_MODES.includes(saved.mode) ? saved.mode : DEFAULT_CALENDAR_VIEW.mode
  const typesOff = (saved?.typesOff ?? []).filter((type) => WORK_ITEM_TYPES.includes(type))
  const accountsOff = (saved?.accountsOff ?? []).filter((id) => typeof id === 'string')
  return { mode, typesOff, accountsOff }
}

// ---------------------------------------------------------------------------
// Days: plain `YYYY-MM-DD` strings, with arithmetic in UTC so a daylight-saving
// change never moves a day (as Galton's calendar does).

/** A calendar day, `YYYY-MM-DD`. */
export type Day = string

const DAY_MS = 86_400_000
const toDate = (day: Day) => new Date(`${day}T00:00:00Z`)
const toDay = (date: Date): Day => date.toISOString().slice(0, 10)

/** Today where the user is, as a Day. */
export function localToday(now = new Date()): Day {
  const pad = (n: number) => String(n).padStart(2, '0')
  return `${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())}`
}

export const addDays = (day: Day, n: number): Day => toDay(new Date(toDate(day).getTime() + n * DAY_MS))
/** The Sunday on or before `day`. */
export const weekStart = (day: Day): Day => addDays(day, -toDate(day).getUTCDay())
export const monthStart = (day: Day): Day => `${day.slice(0, 8)}01`
export function addMonths(day: Day, n: number): Day {
  const date = toDate(monthStart(day))
  date.setUTCMonth(date.getUTCMonth() + n)
  return toDay(date)
}
export const monthEnd = (day: Day): Day => addDays(addMonths(day, 1), -1)
export const sameMonth = (a: Day, b: Day) => a.slice(0, 7) === b.slice(0, 7)

/** A Day formatted for people, in English. */
export function formatDay(day: Day, options: Intl.DateTimeFormatOptions): string {
  return new Intl.DateTimeFormat('en-US', { timeZone: 'UTC', ...options }).format(toDate(day))
}

export const WEEKDAYS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'] as const

/** The day a `scheduled` value falls on, and its time (`HH:MM`) when it has one. */
export function splitScheduled(scheduled: string): { day: Day; time?: string } {
  const [day, time] = scheduled.split('T') as [Day, string | undefined]
  return time ? { day, time: time.slice(0, 5) } : { day }
}

// ---------------------------------------------------------------------------
// The range on screen

/** The first and last day a view shows: six weeks for a month, a Sunday-to-Saturday week, the day itself (Work Item 210), or the month's own days for the agenda. */
export function calendarRange(mode: CalendarMode, anchor: Day): { start: Day; end: Day } {
  if (mode === 'day') return { start: anchor, end: anchor }
  if (mode === 'week') {
    const start = weekStart(anchor)
    return { start, end: addDays(start, 6) }
  }
  if (mode === 'agenda') return { start: monthStart(anchor), end: monthEnd(anchor) }
  const start = weekStart(monthStart(anchor))
  return { start, end: addDays(start, 41) }
}

/** What ‹ and › move the anchor by: a day, a week, or a month. */
export function stepAnchor(mode: CalendarMode, anchor: Day, n: number): Day {
  if (mode === 'day') return addDays(anchor, n)
  return mode === 'week' ? addDays(anchor, 7 * n) : addMonths(anchor, n)
}

/** The toolbar's heading for the range. */
export function calendarHeading(mode: CalendarMode, anchor: Day): string {
  if (mode === 'day') return formatDay(anchor, { weekday: 'long', month: 'long', day: 'numeric', year: 'numeric' })
  if (mode === 'week') {
    const { start, end } = calendarRange('week', anchor)
    return `${formatDay(start, { month: 'short', day: 'numeric' })} – ${formatDay(end, { month: 'short', day: 'numeric', year: 'numeric' })}`
  }
  return formatDay(monthStart(anchor), { month: 'long', year: 'numeric' })
}

// ---------------------------------------------------------------------------
// Entries

/** Why a Work Item is on a day: its `due` date or its `scheduled` one. */
export type EntryKind = 'due' | 'scheduled'

/** `done`: the Work Item is in a done State. `overdue`: its due day has passed and it isn't. */
export type EntryStatus = 'open' | 'done' | 'overdue'

/** One Work Item on one day. A Work Item with both dates appears twice. */
export interface CalendarEntry {
  /** Unique among entries: `<kind>:<id>`. */
  key: string
  item: WorkItem
  kind: EntryKind
  day: Day
  /** `HH:MM`, for a `scheduled` time. */
  time?: string
  status: EntryStatus
  parentTitle?: string
}

/**
 * One external Event on one day (Work Item 50). A multi-day Event is on each
 * of its days, `continues` on all but the first. Timed Events land on the
 * local day and time of their UTC instants, so a meeting set in another zone
 * shows when it happens here.
 */
export interface EventEntry {
  /** Unique among entries: `event:<account>:<event>:<day>`. */
  key: string
  event: ExternalEvent
  account: CalendarAccount
  day: Day
  /** `HH:MM` local, for a timed Event's start on this day. */
  time?: string
  /** `HH:MM` local, for a timed Event's end on this day. */
  endTime?: string
  continues: boolean
}

export interface CalendarDay {
  day: Day
  entries: CalendarEntry[]
  /** External Events on the day, all-day ones first, then by time. */
  events: EventEntry[]
}

/** What the Calendar shows from Calendar accounts: the accounts, their Events for the range, and how each is doing. */
export interface ExternalCalendars {
  accounts: CalendarAccount[]
  events: ExternalEvent[]
  statuses: AccountStatus[]
}

export interface Calendar {
  start: Day
  end: Day
  today: Day
  heading: string
  /** Every day in the range, in order, with the entries shown on it. */
  days: CalendarDay[]
  /** Work Items past their due day and not done, wherever on the calendar they are, oldest first. */
  overdue: CalendarEntry[]
  /** Entries in the range by type, before the legend's toggles, for the legend's counts. */
  counts: Record<WorkItemType, number>
  /** Event days in the range by account, before the legend's toggles, for the legend's counts. */
  eventCounts: Record<string, number>
  /** Accounts whose last fetch failed, with why, for the Calendar's callout. */
  failed: { account: CalendarAccount; error: string }[]
  /** The day's hour-by-hour layout, in the day view only. */
  timeline?: DayTimeline
}

const TYPE_ORDER: Record<WorkItemType, number> = { Epic: 0, Feature: 1, 'User Story': 2, Bug: 3, Issue: 4 }

/** Timed entries first, by time; then by type, rank and ID, so a day reads the same way each time. */
function byTimeThenOrder(a: CalendarEntry, b: CalendarEntry): number {
  if ((a.time ?? '~') !== (b.time ?? '~')) return (a.time ?? '~') < (b.time ?? '~') ? -1 : 1
  if (a.item.type !== b.item.type) return TYPE_ORDER[a.item.type] - TYPE_ORDER[b.item.type]
  const rank = (a.item.rank ?? Infinity) - (b.item.rank ?? Infinity)
  if (rank !== 0 && Number.isFinite(rank)) return rank
  return a.item.id - b.item.id
}

/** Every dated entry of every valid Work Item. */
export function calendarEntries(checked: readonly CheckedWorkItem[], today: Day): CalendarEntry[] {
  // An ID is unique only within its Repo: a Parent is in the same Repo, and keys carry the Repo.
  const ref = (item: WorkItem, id = item.id) => (item.repo ? `${item.repo}/${id}` : `${id}`)
  const titles = new Map<string, string>()
  for (const file of checked) if (file.status === 'valid') titles.set(ref(file.item), file.item.title)
  const entries: CalendarEntry[] = []
  for (const file of checked) {
    if (file.status !== 'valid') continue
    const { item } = file
    const { done } = item
    const parentTitle = item.parent !== undefined ? titles.get(ref(item, item.parent)) : undefined
    if (item.due) {
      const status: EntryStatus = done ? 'done' : item.due < today ? 'overdue' : 'open'
      entries.push({ key: `due:${ref(item)}`, item, kind: 'due', day: item.due, status, parentTitle })
    }
    if (item.scheduled) {
      const { day, time } = splitScheduled(item.scheduled)
      entries.push({ key: `scheduled:${ref(item)}`, item, kind: 'scheduled', day, time, status: done ? 'done' : 'open', parentTitle })
    }
  }
  return entries
}

// ---------------------------------------------------------------------------
// External Events

/** The local day and `HH:MM` of a UTC instant, in `timeZone` (this machine's by default). */
export function localDayTime(iso: string, timeZone?: string): { day: Day; time: string } {
  const parts = new Intl.DateTimeFormat('en-US', {
    ...(timeZone ? { timeZone } : {}),
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    hourCycle: 'h23',
  }).formatToParts(new Date(iso))
  const get = (type: Intl.DateTimeFormatPartTypes) => parts.find((part) => part.type === type)?.value ?? '00'
  return { day: `${get('year')}-${get('month')}-${get('day')}`, time: `${get('hour')}:${get('minute')}` }
}

/** All-day Events first, then by start time, then by title, so a day reads the same way each time. */
function byEventTime(a: EventEntry, b: EventEntry): number {
  if ((a.time ?? '') !== (b.time ?? '')) return (a.time ?? '') < (b.time ?? '') ? -1 : 1
  return a.event.title.localeCompare(b.event.title) || a.key.localeCompare(b.key)
}

/**
 * The Events of `external` on each day of `[start, end]`: an all-day Event on
 * each of its days, a timed one on each local day it spans, with its times
 * on that day. Accounts missing from `external.accounts` are left out.
 */
export function eventEntries(external: ExternalCalendars, start: Day, end: Day, timeZone?: string): EventEntry[] {
  const accounts = new Map(external.accounts.map((account) => [account.id, account]))
  const entries: EventEntry[] = []
  for (const event of external.events) {
    const account = accounts.get(event.accountId)
    if (!account) continue
    const key = (day: Day) => `event:${account.id}:${event.id}:${day}`
    if (event.allDay) {
      // `end` is exclusive: a one-day Event ends the next day.
      const last = addDays(event.end, -1)
      for (let day = event.start < start ? start : event.start; day <= end && day <= last; day = addDays(day, 1)) {
        entries.push({ key: key(day), event, account, day, continues: day !== event.start })
      }
      continue
    }
    const from = localDayTime(event.start, timeZone)
    const to = localDayTime(event.end, timeZone)
    // An Event ending at midnight ends on the day before, not at 00:00 on the next.
    const lastDay = to.time === '00:00' && to.day > from.day ? addDays(to.day, -1) : to.day
    for (let day = from.day < start ? start : from.day; day <= end && day <= lastDay; day = addDays(day, 1)) {
      const first = day === from.day
      const lastOne = day === lastDay
      entries.push({
        key: key(day),
        event,
        account,
        day,
        time: first ? from.time : undefined,
        ...(lastOne && to.time !== '00:00' ? { endTime: to.time } : {}),
        continues: !first,
      })
    }
  }
  return entries.sort(byEventTime)
}

// ---------------------------------------------------------------------------
// The day view (Work Item 210): one day by the hour

/** How long a scheduled Work Item takes on the timeline: `scheduled` has a start and no end. */
export const SCHEDULED_MINUTES = 30
/** The shortest block drawn, so a five-minute Event can still be read and clicked. */
export const MIN_BLOCK_MINUTES = 15
const DAY_MINUTES = 24 * 60

/** Something timed on the day's timeline, in minutes from midnight, in one of `lanes` side-by-side lanes. */
export type TimedBlock = { key: string; start: number; end: number; lane: number; lanes: number } & (
  | { kind: 'entry'; entry: CalendarEntry }
  | { kind: 'event'; entry: EventEntry }
)

export interface DayTimeline {
  day: Day
  /** The band at the top: due dates, date-only scheduled days, all-day Events, and timed Events covering the whole day. */
  allDay: { entries: CalendarEntry[]; events: EventEntry[] }
  /** Timed Work Items and Events, by start, with overlapping ones side by side. */
  timed: TimedBlock[]
  /** Minutes from midnight now, when the day is today, for the now line. */
  nowMinutes?: number
}

const minutes = (time: string) => Number(time.slice(0, 2)) * 60 + Number(time.slice(3, 5))

/** `HH:MM` for minutes from midnight. */
export function timeOfMinutes(total: number): string {
  const pad = (n: number) => String(n).padStart(2, '0')
  return `${pad(Math.floor(total / 60))}:${pad(total % 60)}`
}

/**
 * One day of the Calendar laid out by the hour. A scheduled Work Item with a
 * time takes `SCHEDULED_MINUTES` from it; a timed Event runs from its start
 * on this day (midnight when it began earlier) to its end (midnight when it
 * goes on). Blocks that overlap share the width in lanes, as a cluster: every
 * block in a run of overlapping ones has the same lane count.
 */
export function dayTimeline(shown: CalendarDay, now: Date): DayTimeline {
  const allDay: DayTimeline['allDay'] = { entries: [], events: [] }
  type Unplaced = Omit<TimedBlock, 'lane' | 'lanes'>
  const blocks: Unplaced[] = []
  for (const entry of shown.events) {
    const start = entry.time ? minutes(entry.time) : entry.continues && !entry.event.allDay ? 0 : undefined
    const end = entry.endTime ? minutes(entry.endTime) : DAY_MINUTES
    if (start === undefined || (start === 0 && end === DAY_MINUTES)) allDay.events.push(entry)
    else blocks.push({ key: entry.key, kind: 'event', entry, start, end: Math.max(end, start) })
  }
  for (const entry of shown.entries) {
    if (entry.kind === 'scheduled' && entry.time) {
      const start = minutes(entry.time)
      blocks.push({ key: entry.key, kind: 'entry', entry, start, end: Math.min(DAY_MINUTES, start + SCHEDULED_MINUTES) })
    } else allDay.entries.push(entry)
  }
  // By start, longer first, then Events before Work Items and by key, so a day lays out the same way each time.
  blocks.sort((a, b) => a.start - b.start || b.end - a.end || (a.kind === b.kind ? (a.key < b.key ? -1 : 1) : a.kind === 'event' ? -1 : 1))

  const timed: TimedBlock[] = []
  // Each lane's drawn end; a cluster ends when every lane is free.
  let laneEnds: number[] = []
  let cluster: TimedBlock[] = []
  const closeCluster = () => {
    for (const block of cluster) block.lanes = laneEnds.length
    cluster = []
    laneEnds = []
  }
  for (const block of blocks) {
    const drawnEnd = Math.min(DAY_MINUTES, Math.max(block.end, block.start + MIN_BLOCK_MINUTES))
    if (laneEnds.length > 0 && laneEnds.every((end) => end <= block.start)) closeCluster()
    let lane = laneEnds.findIndex((end) => end <= block.start)
    if (lane === -1) lane = laneEnds.push(drawnEnd) - 1
    else laneEnds[lane] = drawnEnd
    const placed = { ...block, lane, lanes: 1 } as TimedBlock
    cluster.push(placed)
    timed.push(placed)
  }
  closeCluster()

  const today = localToday(now)
  return {
    day: shown.day,
    allDay,
    timed,
    ...(shown.day === today ? { nowMinutes: now.getHours() * 60 + now.getMinutes() } : {}),
  }
}

/** The Calendar for a view and anchor day: the range, what lands on each day, and what is overdue. */
export function arrangeCalendar(
  checked: readonly CheckedWorkItem[],
  view: CalendarView,
  anchor: Day,
  now: Date,
  external: ExternalCalendars = { accounts: [], events: [], statuses: [] },
  timeZone?: string,
): Calendar {
  const today = localToday(now)
  const { start, end } = calendarRange(view.mode, anchor)
  const all = calendarEntries(checked, today)
  const off = new Set(view.typesOff)
  const accountsOff = new Set(view.accountsOff)

  const eventCounts: Record<string, number> = Object.fromEntries(external.accounts.map((account) => [account.id, 0]))
  const eventsByDay = new Map<Day, EventEntry[]>()
  for (const entry of eventEntries(external, start, end, timeZone)) {
    eventCounts[entry.account.id] = (eventCounts[entry.account.id] ?? 0) + 1
    if (accountsOff.has(entry.account.id)) continue
    const list = eventsByDay.get(entry.day) ?? []
    list.push(entry)
    eventsByDay.set(entry.day, list)
  }
  const failed = external.statuses.flatMap((status) => {
    const account = external.accounts.find((a) => a.id === status.id)
    return account && status.state === 'failed' && status.error ? [{ account, error: status.error }] : []
  })

  const counts: Record<WorkItemType, number> = { Epic: 0, Feature: 0, 'User Story': 0, Bug: 0, Issue: 0 }
  const byDay = new Map<Day, CalendarEntry[]>()
  for (const entry of all) {
    if (entry.day < start || entry.day > end) continue
    counts[entry.item.type]++
    if (off.has(entry.item.type)) continue
    const list = byDay.get(entry.day) ?? []
    list.push(entry)
    byDay.set(entry.day, list)
  }
  const days: CalendarDay[] = []
  for (let day = start; day <= end; day = addDays(day, 1)) {
    days.push({ day, entries: (byDay.get(day) ?? []).sort(byTimeThenOrder), events: eventsByDay.get(day) ?? [] })
  }

  const overdue = all
    .filter((entry) => entry.status === 'overdue')
    .sort((a, b) => (a.day === b.day ? byTimeThenOrder(a, b) : a.day < b.day ? -1 : 1))

  return {
    start,
    end,
    today,
    heading: calendarHeading(view.mode, anchor),
    days,
    overdue,
    counts,
    eventCounts,
    failed,
    ...(view.mode === 'day' ? { timeline: dayTimeline(days[0]!, now) } : {}),
  }
}
