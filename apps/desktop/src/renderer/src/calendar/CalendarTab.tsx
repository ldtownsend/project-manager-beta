import type { IDockviewPanelProps } from 'dockview-react'
import { Timer } from 'lucide-react'
import { useEffect, useRef, useState, type CSSProperties, type DragEvent } from 'react'
import {
  addDays,
  arrangeCalendar,
  CALENDAR_MODES,
  calendarRange,
  calendarView,
  formatDay,
  localToday,
  sameMonth,
  stepAnchor,
  timeOfMinutes,
  WEEKDAYS,
  type Calendar,
  type CalendarDay,
  type CalendarEntry,
  type CalendarMode,
  type CalendarView,
  type Day,
  type EventEntry,
  type TimedBlock,
} from '../../../shared/calendar'
import { ACCOUNT_KIND_LABEL, type AccountColor, type CalendarAccount } from '../../../shared/calendarAccounts'
import { CALENDAR_ENTRY_DRAG_TYPE, planDateSet } from '../../../shared/calendarMoves'
import { CALENDAR_PROVIDER_LABEL, WORK_ITEM_TYPES, type WorkItem, type WorkItemType } from '../../../shared/workItems'
import { WORK_ITEM_DRAG_TYPE, type FileItem, type PanelParams } from '../shell/items'
import { openItem, type OpenOptions } from '../shell/tabs'
import { startTimerOn } from '../shell/titleBarTimer'
import { ACCOUNT_SWATCH } from '../settings/accountColors'
import { useWorkItems } from '../workItems/useWorkItems'
import { announceChanges } from '../workspaceChanges'
import { useExternalCalendars } from './useExternalCalendars'
import type { TimerSubject } from '../../../shared/clock'

type OpenWorkItem = (path: string, options: Pick<OpenOptions, 'preview'>) => void

/**
 * Dropping a Work Item on a day (Work Item 47): from the Board or the Explorer
 * it sets `due` (`scheduled` with ⌥ held); a chip dragged from another day
 * moves its own date. Handlers for any element standing for a day.
 */
interface DayDrop {
  onDragOver: (event: DragEvent) => void
  onDragLeave: (event: DragEvent) => void
  onDrop: (event: DragEvent) => void
}

/** Sets a Work Item's date, then tells open tabs and the Calendar about the file written (the main process never echoes its own writes). */
async function dropOnDay(path: string, day: Day, drop: Parameters<typeof planDateSet>[1]) {
  const result = await window.desktop.workItems.setDate(path, planDateSet(day, drop))
  if (result.status === 'saved') announceChanges([result.path])
  else if (result.status === 'rejected') console.error(result.problems.join(' '))
}

/**
 * A Calendar tab (Work Item 46): Work Items by their due and scheduled days in
 * a month grid, a week, one day by the hour (Work Item 210), or an agenda of
 * the days that have any, with a drawer
 * for one day and a callout for what is overdue. Ported from the Galton
 * dashboard's calendar. Its view (mode, legend toggles) lives in the panel's
 * params, so each Calendar tab keeps its own and the saved layout restores it;
 * the day it is looking at starts at today.
 */
export function CalendarTab({ params, api, containerApi }: IDockviewPanelProps<PanelParams>) {
  const checked = useWorkItems()
  const view = calendarView(params.calendar)
  const setView = (patch: Partial<CalendarView>) => api.updateParameters({ ...params, calendar: { ...view, ...patch } })
  const [anchor, setAnchor] = useState<Day>(() => localToday())
  /** The day the drawer shows, if open. */
  const [day, setDay] = useState<Day | null>(null)
  /** The day a Work Item is being dragged over, if any. */
  const [dropping, setDropping] = useState<Day | null>(null)
  const section = useRef<HTMLElement>(null)

  // A Work Item dragged over the Calendar is for a day, not for the tab area to open (as the Chat does for chips).
  useEffect(() => {
    const listener = containerApi.onWillShowOverlay((event) => {
      const native = event.nativeEvent
      const overCalendar = native.target instanceof Node && section.current?.contains(native.target)
      const types = 'dataTransfer' in native ? native.dataTransfer?.types : undefined
      if (overCalendar && types?.includes(WORK_ITEM_DRAG_TYPE)) event.preventDefault()
    })
    return () => listener.dispose()
  }, [containerApi])

  // The day view's now line moves with the clock: draw again each minute while it shows.
  const [, setTick] = useState(0)
  useEffect(() => {
    if (view.mode !== 'day') return
    const timer = setInterval(() => setTick((n) => n + 1), 60_000)
    return () => clearInterval(timer)
  }, [view.mode])

  // A Work Item opens in the Tab group beside this Calendar's (splitting if there's none), so the Calendar stays showing.
  const open: OpenWorkItem = (path, { preview }) => {
    api.setActive()
    openItem(containerApi, { kind: 'workItem', path } satisfies FileItem, { toSide: true, preview })
  }

  const range = calendarRange(view.mode, anchor)
  const external = useExternalCalendars(range.start, range.end)
  const calendar = arrangeCalendar(checked ?? [], view, anchor, new Date(), external)

  /** The drop handlers for the element standing for `target`; `timeAt` gives the time of a drop on an hour of the day view. */
  const dayDrop = (target: Day, timeAt?: (event: DragEvent) => string): DayDrop => ({
    onDragOver: (event) => {
      if (!event.dataTransfer.types.includes(WORK_ITEM_DRAG_TYPE)) return
      event.preventDefault()
      event.stopPropagation()
      event.dataTransfer.dropEffect = 'move'
      if (dropping !== target) setDropping(target)
    },
    onDragLeave: (event) => {
      if (!(event.currentTarget as HTMLElement).contains(event.relatedTarget as Node | null)) setDropping((d) => (d === target ? null : d))
    },
    onDrop: (event) => {
      const path = event.dataTransfer.getData(WORK_ITEM_DRAG_TYPE)
      if (!path) return
      event.preventDefault()
      event.stopPropagation()
      setDropping(null)
      const entry = event.dataTransfer.getData(CALENDAR_ENTRY_DRAG_TYPE) || undefined
      const scheduled = calendar.days.flatMap((d) => d.entries).find((e) => e.key === entry)?.item.scheduled
      const time = timeAt?.(event)
      void dropOnDay(path, target, { entry, alt: event.altKey, scheduled, time }).catch((error: unknown) => console.error(error))
    },
  })
  if (!checked) return <section aria-label="Calendar" className="h-full" />

  const step = (n: number) => setAnchor((current) => stepAnchor(view.mode, current, n))
  const showDay = (next: Day) => {
    setDay(next)
    if (view.mode === 'day' ? next !== anchor : !sameMonth(next, anchor) && view.mode !== 'week') setAnchor(next)
  }
  /** Opens `next` in the day view, from the drawer of a day of the month or week (Work Item 210). */
  const openDayView = (next: Day) => {
    setDay(null)
    setAnchor(next)
    setView({ mode: 'day' })
  }
  /** ← and →: the day view steps its day, keeping an open drawer on it; elsewhere an open drawer steps its day, or else the range steps. */
  const move = (n: number) => {
    if (view.mode === 'day') {
      step(n)
      if (day) setDay(addDays(day, n))
    } else if (day) setDay(addDays(day, n))
    else step(n)
  }
  const toggleType = (type: WorkItemType) =>
    setView({ typesOff: view.typesOff.includes(type) ? view.typesOff.filter((t) => t !== type) : [...view.typesOff, type] })
  const toggleAccount = (id: string) =>
    setView({ accountsOff: view.accountsOff.includes(id) ? view.accountsOff.filter((a) => a !== id) : [...view.accountsOff, id] })

  return (
    <section
      ref={section}
      aria-label="Calendar"
      className="relative flex h-full flex-col overflow-hidden outline-none"
      tabIndex={0}
      onDragEnd={() => setDropping(null)}
      onKeyDown={(event) => {
        if ((event.target as HTMLElement).closest('input, textarea')) return
        if (event.key === 'Escape' && day) setDay(null)
        else if (event.key === 'ArrowLeft') move(-1)
        else if (event.key === 'ArrowRight') move(1)
        else if (event.key === 't' || event.key === 'T') {
          setAnchor(calendar.today)
          if (day) setDay(calendar.today)
        } else return
        event.preventDefault()
      }}
    >
      <div className="border-border flex flex-wrap items-center gap-3 border-b px-3 py-2">
        <div className="border-border flex overflow-hidden rounded border">
          <button type="button" aria-label="Previous" className="hover:bg-muted/60 px-2 py-0.5" onClick={() => step(-1)}>
            ‹
          </button>
          <button type="button" className="hover:bg-muted/60 border-border border-x px-2 py-0.5" onClick={() => setAnchor(calendar.today)}>
            Today
          </button>
          <button type="button" aria-label="Next" className="hover:bg-muted/60 px-2 py-0.5" onClick={() => step(1)}>
            ›
          </button>
        </div>
        <h2 className="text-base font-semibold" data-calendar-heading>
          {calendar.heading}
        </h2>
        <span className="flex-1" />
        <ModeSwitch mode={view.mode} onChange={(mode) => setView({ mode })} />
      </div>
      <div className="border-border flex flex-wrap items-center gap-1 border-b px-3 py-1.5 text-xs" role="group" aria-label="Show">
        <span className="text-muted-foreground mr-1">Show</span>
        {WORK_ITEM_TYPES.map((type) => {
          const on = !view.typesOff.includes(type)
          return (
            <button
              key={type}
              type="button"
              aria-pressed={on}
              className={`hover:bg-muted/60 flex items-center gap-1.5 rounded border px-2 py-0.5 ${on ? 'border-border' : 'border-transparent opacity-60'}`}
              onClick={() => toggleType(type)}
            >
              <span aria-hidden className={`size-2.5 rounded-sm border ${TYPE_SWATCH[type]} ${on ? '' : 'bg-transparent!'}`} />
              {TYPE_LABEL[type]}
              <span className="text-muted-foreground">{calendar.counts[type]}</span>
            </button>
          )
        })}
        {external.accounts.length > 0 && <span aria-hidden className="bg-border mx-1 h-4 w-px" />}
        {external.accounts.map((account) => {
          const on = !view.accountsOff.includes(account.id)
          return (
            <button
              key={account.id}
              type="button"
              aria-pressed={on}
              data-account={account.name}
              title={`${account.name} · ${ACCOUNT_KIND_LABEL[account.kind]}`}
              className={`hover:bg-muted/60 flex items-center gap-1.5 rounded border px-2 py-0.5 ${on ? 'border-border' : 'border-transparent opacity-60'}`}
              onClick={() => toggleAccount(account.id)}
            >
              <span aria-hidden className={`size-2.5 rounded-full border ${ACCOUNT_RING[account.color]} ${on ? ACCOUNT_SWATCH[account.color] : ''}`} />
              {account.name}
              <span className="text-muted-foreground">{calendar.eventCounts[account.id] ?? 0}</span>
            </button>
          )
        })}
      </div>
      {calendar.failed.length > 0 && (
        <div role="status" data-accounts-failed className="bg-destructive/10 border-border border-b px-3 py-1.5 text-xs">
          {calendar.failed.map(({ account, error }) => (
            <p key={account.id}>
              <strong>{account.name}</strong> couldn't be loaded: {error}
            </p>
          ))}
        </div>
      )}
      <div className="flex min-h-0 flex-1 flex-col overflow-auto p-3">
        {calendar.overdue.length > 0 && <Overdue entries={calendar.overdue} onOpen={open} onShowDay={showDay} />}
        {view.mode === 'agenda' ? (
          <Agenda calendar={calendar} onOpen={open} onShowDay={showDay} dayDrop={dayDrop} dropping={dropping} />
        ) : view.mode === 'day' && calendar.timeline ? (
          <DayView calendar={calendar} onOpen={open} onShowDay={showDay} dayDrop={dayDrop} dropping={dropping} />
        ) : (
          <Grid
            calendar={calendar}
            mode={view.mode}
            anchor={anchor}
            selected={day}
            onOpen={open}
            onShowDay={showDay}
            dayDrop={dayDrop}
            dropping={dropping}
          />
        )}
      </div>
      {day && (
        <DayDrawer
          day={day}
          today={calendar.today}
          shown={calendar.days.find((d) => d.day === day) ?? null}
          onStep={(n) => setDay(addDays(day, n))}
          onClose={() => setDay(null)}
          onOpenDayView={view.mode === 'day' ? undefined : () => openDayView(day)}
          onOpen={open}
          drop={dayDrop(day)}
          dropping={dropping === day}
        />
      )}
    </section>
  )
}

export function ModeSwitch({ mode, onChange }: { mode: CalendarMode; onChange: (mode: CalendarMode) => void }) {
  return (
    <div role="radiogroup" aria-label="View" className="border-border flex overflow-hidden rounded border">
      {CALENDAR_MODES.map((option) => (
        <button
          key={option}
          type="button"
          role="radio"
          aria-checked={option === mode}
          className={`px-2 py-0.5 capitalize ${option === mode ? 'bg-muted font-medium' : 'hover:bg-muted/60'}`}
          onClick={() => onChange(option)}
        >
          {option}
        </button>
      ))}
    </div>
  )
}

const TYPE_LABEL: Record<WorkItemType, string> = { Epic: 'Epic', Feature: 'Feature', 'User Story': 'Story', Bug: 'Bug', Issue: 'Issue' }

/** Each type's colour, as a chip's left border and tint, and as the legend's swatch. Literal classes, so Tailwind keeps them. */
const TYPE_CHIP: Record<WorkItemType, string> = {
  Epic: 'border-l-orange-500 bg-orange-500/15',
  Feature: 'border-l-violet-500 bg-violet-500/15',
  'User Story': 'border-l-sky-500 bg-sky-500/15',
  Bug: 'border-l-red-500 bg-red-500/15',
  Issue: 'border-l-fuchsia-500 bg-fuchsia-500/15',
}
const TYPE_SWATCH: Record<WorkItemType, string> = {
  Epic: 'border-orange-500 bg-orange-500',
  Feature: 'border-violet-500 bg-violet-500',
  'User Story': 'border-sky-500 bg-sky-500',
  Bug: 'border-red-500 bg-red-500',
  Issue: 'border-fuchsia-500 bg-fuchsia-500',
}

/** The dot at a chip's right names its Parent, by colour: one of eight, from the Parent's ID. */
const PARENT_DOTS = ['bg-emerald-500', 'bg-amber-500', 'bg-fuchsia-500', 'bg-cyan-500', 'bg-lime-500', 'bg-rose-500', 'bg-indigo-500', 'bg-teal-500']
const parentDot = (parent: number | undefined) => (parent === undefined ? 'bg-transparent' : PARENT_DOTS[parent % PARENT_DOTS.length]!)

/** `✓` done, `!` overdue, a time for a scheduled entry. */
function entryMark(entry: CalendarEntry): string {
  if (entry.status === 'done') return '✓ '
  if (entry.status === 'overdue') return '! '
  return entry.time ? `${entry.time} ` : ''
}

const entryLabel = (entry: CalendarEntry) => `#${entry.item.id} ${entry.item.title}`

/** Where a Work Item linked to an external event is, for a tooltip: " · on Google Calendar". */
const linkedNote = (item: WorkItem) => (item.calendar ? ` · on ${CALENDAR_PROVIDER_LABEL[item.calendar.provider]}` : '')

/** The mark on a Work Item that Claude put on an external calendar (Work Item 54). */
function LinkedMark({ item }: { item: WorkItem }) {
  if (!item.calendar) return null
  return (
    <span aria-hidden data-linked={item.calendar.provider} className="text-muted-foreground shrink-0">
      ↗
    </span>
  )
}

/** A chip's drag: the Work Item's path, as the Board and the Explorer give it, plus which of its dates this is. */
function onChipDragStart(entry: CalendarEntry) {
  return (event: DragEvent) => {
    event.dataTransfer.setData(WORK_ITEM_DRAG_TYPE, entry.item.path)
    event.dataTransfer.setData(CALENDAR_ENTRY_DRAG_TYPE, entry.key)
    event.dataTransfer.effectAllowed = 'move'
  }
}

/** `tall`: a block on the day view's timeline, filling its height with the title at the top. */
function Chip({ entry, onOpen, tall }: { entry: CalendarEntry; onOpen: OpenWorkItem; tall?: boolean }) {
  return (
    <button
      type="button"
      aria-label={entryLabel(entry)}
      title={`${entryLabel(entry)} · ${entry.kind === 'due' ? 'due' : 'scheduled'}${entry.parentTitle ? ` · ${entry.parentTitle}` : ''}${linkedNote(entry.item)}`}
      data-entry={entry.key}
      data-status={entry.status}
      draggable
      onDragStart={onChipDragStart(entry)}
      className={`flex w-full ${tall ? 'h-full items-start overflow-hidden' : 'items-center'} gap-1 rounded-sm border-l-[3px] px-1 py-px text-left text-xs leading-5 ${TYPE_CHIP[entry.item.type]} ${
        entry.status === 'done' ? 'opacity-60' : ''
      } ${entry.status === 'overdue' ? 'ring-destructive/60 ring-1 ring-inset' : ''} ${entry.kind === 'scheduled' ? 'border-dashed' : ''} hover:brightness-95 dark:hover:brightness-110`}
      onClick={(event) => {
        if (event.detail === 1) onOpen(entry.item.path, { preview: true })
      }}
      onDoubleClick={() => onOpen(entry.item.path, { preview: false })}
    >
      <span className={`truncate ${entry.status === 'done' ? 'line-through' : ''}`}>
        {entryMark(entry)}
        {entry.item.title}
      </span>
      <LinkedMark item={entry.item} />
      <span aria-hidden className={`ml-auto size-1.5 shrink-0 rounded-full ${parentDot(entry.item.parent)}`} />
    </button>
  )
}

/** An Event chip's left border and tint in its account's colour, and the legend swatch's ring. Literal classes, so Tailwind keeps them. */
const ACCOUNT_CHIP: Record<AccountColor, string> = {
  emerald: 'border-l-emerald-500 bg-emerald-500/15',
  amber: 'border-l-amber-500 bg-amber-500/15',
  rose: 'border-l-rose-500 bg-rose-500/15',
  cyan: 'border-l-cyan-500 bg-cyan-500/15',
  fuchsia: 'border-l-fuchsia-500 bg-fuchsia-500/15',
  lime: 'border-l-lime-500 bg-lime-500/15',
  indigo: 'border-l-indigo-500 bg-indigo-500/15',
  stone: 'border-l-stone-500 bg-stone-500/15',
}
const ACCOUNT_RING: Record<AccountColor, string> = {
  emerald: 'border-emerald-500',
  amber: 'border-amber-500',
  rose: 'border-rose-500',
  cyan: 'border-cyan-500',
  fuchsia: 'border-fuchsia-500',
  lime: 'border-lime-500',
  indigo: 'border-indigo-500',
  stone: 'border-stone-500',
}

/** `09:00 Standup`; `↳ Offsite` on a later day of a multi-day Event. */
function eventLabel(entry: EventEntry): string {
  if (entry.continues) return `↳ ${entry.event.title}`
  return entry.time ? `${entry.time} ${entry.event.title}` : entry.event.title
}

/** When an Event is, for its row: `09:00 – 09:30`, `all day`, `until 01:00`. */
function eventWhen(entry: EventEntry): string {
  if (entry.event.allDay) return entry.continues ? 'all day, continued' : 'all day'
  if (entry.continues) return entry.endTime ? `until ${entry.endTime}` : 'all day, continued'
  return entry.endTime ? `${entry.time} – ${entry.endTime}` : (entry.time ?? '')
}

/** An external Event on a day: read-only, in its account's colour; clicking shows the day's details in the drawer. */
function EventChip({ entry, onShowDay, tall }: { entry: EventEntry; onShowDay: (day: Day) => void; tall?: boolean }) {
  return (
    <button
      type="button"
      aria-label={eventLabel(entry)}
      title={`${entry.event.title} · ${eventWhen(entry)} · ${entry.account.name}`}
      data-event={entry.key}
      className={`flex w-full ${tall ? 'h-full items-start overflow-hidden' : 'items-center'} gap-1 rounded-sm border-l-[3px] px-1 py-px text-left text-xs leading-5 ${ACCOUNT_CHIP[entry.account.color]} ${
        entry.continues ? 'opacity-75' : ''
      } hover:brightness-95 dark:hover:brightness-110`}
      onClick={() => onShowDay(entry.day)}
    >
      <span className="truncate">{eventLabel(entry)}</span>
      <span aria-hidden className={`ml-auto size-1.5 shrink-0 rounded-full ${ACCOUNT_SWATCH[entry.account.color]}`} />
    </button>
  )
}

/** Starts the title bar timer on an entry (Work Item 204). */
function StartTimer({ subject }: { subject: TimerSubject }) {
  return (
    <button
      type="button"
      aria-label={`Start timer on ${subject.title}`}
      title="Start timer"
      className="text-muted-foreground hover:bg-muted hover:text-foreground flex shrink-0 items-center rounded px-1.5 py-1"
      onClick={() => startTimerOn(subject)}
    >
      <Timer aria-hidden className="size-3.5" strokeWidth={1.6} />
    </button>
  )
}

/** An Event in the agenda or the drawer, with its details when `details` is set. */
function EventRow({ entry, details }: { entry: EventEntry; details?: boolean }) {
  const { event, account } = entry
  return (
    <li data-event={entry.key} className={`rounded border-l-[3px] px-2 py-1 text-sm ${ACCOUNT_CHIP[account.color]}`}>
      <div className="flex items-center gap-2">
        <span className="min-w-0 flex-1 truncate">{event.title}</span>
        <span className="text-muted-foreground shrink-0 text-xs">{eventWhen(entry)}</span>
        <span aria-hidden title={account.name} className={`size-1.5 shrink-0 rounded-full ${ACCOUNT_SWATCH[account.color]}`} />
        <StartTimer subject={{ kind: 'event', title: event.title }} />
      </div>
      {details && (
        <div className="text-muted-foreground mt-0.5 space-y-0.5 text-xs">
          <p>{account.name}</p>
          {event.location && <p>{event.location}</p>}
          {event.description && <p className="whitespace-pre-wrap">{event.description}</p>}
        </div>
      )}
    </li>
  )
}

const MONTH_CHIPS = 4

function Grid({
  calendar,
  mode,
  anchor,
  selected,
  onOpen,
  onShowDay,
  dayDrop,
  dropping,
}: {
  calendar: Calendar
  mode: CalendarMode
  anchor: Day
  selected: Day | null
  onOpen: OpenWorkItem
  onShowDay: (day: Day) => void
  dayDrop: (day: Day) => DayDrop
  dropping: Day | null
}) {
  return (
    // Month weeks share the height but never go below a cell's minimum: Tailwind's `auto-rows-fr` (minmax(0, 1fr)) let a short window
    // squeeze the rows under the cells, so each cell overlapped the next week's. A grid taller than the tab scrolls instead.
    <div
      role="grid"
      aria-label={calendar.heading}
      className={`grid grid-cols-7 gap-px ${mode === 'month' ? 'grid-rows-[auto] auto-rows-[minmax(--spacing(24),1fr)]' : ''} flex-1`}
    >
      {WEEKDAYS.map((weekday) => (
        <div key={weekday} role="columnheader" className="text-muted-foreground px-1 pb-1 text-center text-xs font-semibold uppercase">
          {weekday}
        </div>
      ))}
      {calendar.days.map(({ day, entries, events }) => {
        const total = events.length + entries.length
        const cap = mode === 'month' ? MONTH_CHIPS : total
        const out = mode === 'month' && !sameMonth(day, anchor)
        const isToday = day === calendar.today
        return (
          <div
            key={day}
            role="gridcell"
            aria-label={formatDay(day, { weekday: 'long', month: 'long', day: 'numeric' })}
            data-day={day}
            data-today={isToday || undefined}
            data-drop-target={dropping === day || undefined}
            className={`border-border flex min-h-24 flex-col gap-0.5 overflow-hidden rounded border p-1 ${out ? 'opacity-50' : ''} ${day < calendar.today && !isToday ? 'bg-muted/40' : ''} ${
              selected === day ? 'ring-primary ring-1' : ''
            } ${dropping === day ? 'bg-accent' : ''}`}
            {...dayDrop(day)}
          >
            <button
              type="button"
              aria-label={`Show ${formatDay(day, { weekday: 'long', month: 'long', day: 'numeric' })}`}
              className={`hover:bg-muted self-start rounded px-1 text-xs ${isToday ? 'bg-primary text-primary-foreground font-semibold' : 'text-muted-foreground'}`}
              onClick={() => onShowDay(day)}
            >
              {day.endsWith('-01') || day === calendar.start ? formatDay(day, { month: 'short', day: 'numeric' }) : Number(day.slice(8))}
            </button>
            {events.slice(0, cap).map((entry) => (
              <EventChip key={entry.key} entry={entry} onShowDay={onShowDay} />
            ))}
            {entries.slice(0, Math.max(0, cap - events.length)).map((entry) => (
              <Chip key={entry.key} entry={entry} onOpen={onOpen} />
            ))}
            {total > cap && (
              <button type="button" className="text-muted-foreground hover:text-foreground self-start px-1 text-xs" onClick={() => onShowDay(day)}>
                +{total - cap} more
              </button>
            )}
          </div>
        )
      })}
    </div>
  )
}

/** One hour's height on the day view's timeline, in pixels. */
const HOUR_PX = 48
/** The width of the hour labels at the timeline's left: Tailwind's `w-14`. */
const GUTTER = '3.5rem'
/** The hour the day view first scrolls to, unless something timed starts earlier. */
const FIRST_HOUR = 8
const HOURS = Array.from({ length: 24 }, (_, hour) => hour)

/** Where a block sits on the timeline: its minutes down, its lane across. */
function blockStyle(block: TimedBlock): CSSProperties {
  const width = `(100% - ${GUTTER} - 0.5rem)`
  return {
    top: (block.start / 60) * HOUR_PX,
    height: Math.max(((block.end - block.start) / 60) * HOUR_PX, HOUR_PX / 4) - 2,
    left: `calc(${GUTTER} + ${width} * ${block.lane / block.lanes})`,
    width: `calc(${width} / ${block.lanes} - 2px)`,
  }
}

/**
 * The day view (Work Item 210): one day as a column of hours, timed Work Items
 * and Events placed at their times, side by side where they overlap, and the
 * day's all-day entries in a band at the top. A Work Item dropped on an hour is
 * scheduled at it; dropped on the band, it lands on the day as on the month.
 */
function DayView({
  calendar,
  onOpen,
  onShowDay,
  dayDrop,
  dropping,
}: {
  calendar: Calendar
  onOpen: OpenWorkItem
  onShowDay: (day: Day) => void
  dayDrop: (day: Day, timeAt?: (event: DragEvent) => string) => DayDrop
  dropping: Day | null
}) {
  const timeline = calendar.timeline!
  const { day, allDay, timed, nowMinutes } = timeline
  const scroller = useRef<HTMLDivElement>(null)
  /** The hour a Work Item is being dragged over, if any. */
  const [hour, setHour] = useState<number | null>(null)
  const firstStart = timed[0]?.start

  // Open on the morning, or earlier when something starts before it; again when the day changes, not when its entries do.
  const scrolledFor = useRef<Day | null>(null)
  useEffect(() => {
    if (scrolledFor.current === day || !scroller.current) return
    scrolledFor.current = day
    const from = Math.min(firstStart ?? FIRST_HOUR * 60, FIRST_HOUR * 60)
    scroller.current.scrollTop = Math.max(0, ((from - 30) / 60) * HOUR_PX)
  }, [day, firstStart])

  const hourAt = (event: DragEvent) => {
    const rect = (event.currentTarget as HTMLElement).getBoundingClientRect()
    return Math.min(23, Math.max(0, Math.floor((event.clientY - rect.top) / HOUR_PX)))
  }
  const band = dayDrop(day)
  const hours = dayDrop(day, (event) => timeOfMinutes(hourAt(event) * 60))
  const allDayEmpty = allDay.entries.length === 0 && allDay.events.length === 0
  const label = formatDay(day, { weekday: 'long', month: 'long', day: 'numeric' })

  return (
    <div data-day-view={day} data-today={day === calendar.today || undefined} className="border-border flex min-h-0 flex-1 flex-col overflow-hidden rounded border">
      <div
        role="group"
        aria-label={`All day, ${label}`}
        data-all-day={day}
        data-drop-target={(dropping === day && hour === null) || undefined}
        className={`border-border flex items-start border-b py-1 pr-2 ${dropping === day && hour === null ? 'bg-accent' : ''}`}
        {...band}
        onDragOver={(event) => {
          band.onDragOver(event)
          setHour(null)
        }}
      >
        <span className="text-muted-foreground w-14 shrink-0 pt-0.5 pr-2 text-right text-xs">all day</span>
        <div className="flex min-h-6 min-w-0 flex-1 flex-col gap-0.5">
          {allDay.events.map((entry) => (
            <EventChip key={entry.key} entry={entry} onShowDay={onShowDay} />
          ))}
          {allDay.entries.map((entry) => (
            <Chip key={entry.key} entry={entry} onOpen={onOpen} />
          ))}
          {allDayEmpty && <span className="text-muted-foreground px-1 text-xs leading-6">Nothing all day</span>}
        </div>
      </div>
      <div ref={scroller} className="min-h-0 flex-1 overflow-auto">
        <div
          role="group"
          aria-label={`Hours, ${label}`}
          data-timeline={day}
          className="relative"
          style={{ height: 24 * HOUR_PX }}
          {...hours}
          onDragOver={(event) => {
            hours.onDragOver(event)
            if (event.defaultPrevented) setHour(hourAt(event))
          }}
          onDragLeave={(event) => {
            hours.onDragLeave(event)
            if (!event.currentTarget.contains(event.relatedTarget as Node | null)) setHour(null)
          }}
          onDrop={(event) => {
            setHour(null)
            hours.onDrop(event)
          }}
        >
          {HOURS.map((h) => (
            <div
              key={h}
              data-hour={timeOfMinutes(h * 60)}
              data-drop-target={(dropping === day && hour === h) || undefined}
              className={`border-border absolute inset-x-0 flex border-t ${dropping === day && hour === h ? 'bg-accent' : ''}`}
              style={{ top: h * HOUR_PX, height: HOUR_PX }}
            >
              <span className="text-muted-foreground w-14 shrink-0 pt-0.5 pr-2 text-right text-xs">{timeOfMinutes(h * 60)}</span>
            </div>
          ))}
          {timed.map((block) => (
            <div key={block.key} data-block={block.key} data-lane={`${block.lane}/${block.lanes}`} className="bg-card absolute rounded-sm" style={blockStyle(block)}>
              {block.kind === 'entry' ? <Chip entry={block.entry} onOpen={onOpen} tall /> : <EventChip entry={block.entry} onShowDay={onShowDay} tall />}
            </div>
          ))}
          {nowMinutes !== undefined && (
            <div
              aria-hidden
              data-now
              className="pointer-events-none absolute right-0 h-0.5 bg-red-500"
              style={{ top: (nowMinutes / 60) * HOUR_PX, left: GUTTER }}
            />
          )}
        </div>
      </div>
    </div>
  )
}

function Row({ entry, showDay, onOpen }: { entry: CalendarEntry; showDay?: boolean; onOpen: OpenWorkItem }) {
  const link = entry.item.calendar
  return (
    <li className="flex items-center gap-1">
      <button
        type="button"
        aria-label={entryLabel(entry)}
        data-entry={entry.key}
        draggable
        onDragStart={onChipDragStart(entry)}
        className={`hover:bg-muted/60 flex min-w-0 flex-1 items-center gap-2 rounded border-l-[3px] px-2 py-1 text-left text-sm ${TYPE_CHIP[entry.item.type]} ${
          entry.status === 'done' ? 'opacity-60' : ''
        }`}
        onClick={(event) => {
          if (event.detail === 1) onOpen(entry.item.path, { preview: true })
        }}
        onDoubleClick={() => onOpen(entry.item.path, { preview: false })}
      >
        <span className="text-muted-foreground shrink-0 text-xs">#{entry.item.id}</span>
        <span className={`min-w-0 flex-1 truncate ${entry.status === 'done' ? 'line-through' : ''}`}>{entry.item.title}</span>
        {link && !link.url && <LinkedMark item={entry.item} />}
        <span className="text-muted-foreground shrink-0 text-xs">
          {showDay ? `${formatDay(entry.day, { month: 'short', day: 'numeric' })} · ` : ''}
          {entry.kind === 'due' ? (entry.status === 'overdue' ? 'overdue' : 'due') : entry.time ? `scheduled ${entry.time}` : 'scheduled'}
        </span>
        <span aria-hidden className={`size-1.5 shrink-0 rounded-full ${parentDot(entry.item.parent)}`} />
      </button>
      {link?.url && (
        // Outside the row's button; the window sends http(s) links to the system browser.
        <a
          href={link.url}
          target="_blank"
          rel="noreferrer"
          data-linked={link.provider}
          aria-label={`Open #${entry.item.id} in ${CALENDAR_PROVIDER_LABEL[link.provider]}`}
          title={`Open in ${CALENDAR_PROVIDER_LABEL[link.provider]}`}
          className="text-muted-foreground hover:bg-muted hover:text-foreground shrink-0 rounded px-1.5 py-1"
        >
          ↗
        </a>
      )}
      <StartTimer subject={{ kind: 'workItem', path: entry.item.path, id: entry.item.id, title: entry.item.title }} />
    </li>
  )
}

function Overdue({ entries, onOpen, onShowDay }: { entries: CalendarEntry[]; onOpen: OpenWorkItem; onShowDay: (day: Day) => void }) {
  return (
    <section aria-label="Overdue" className="bg-destructive/10 mb-3 rounded px-3 py-2 text-sm">
      <p className="mb-1">
        <strong>{entries.length === 1 ? '1 Work Item is' : `${entries.length} Work Items are`} past the due date.</strong>{' '}
        <button type="button" className="underline" onClick={() => onShowDay(entries[0]!.day)}>
          Show the oldest
        </button>
      </p>
      <ul className="flex flex-col gap-1">
        {entries.map((entry) => (
          <Row key={entry.key} entry={entry} showDay onOpen={onOpen} />
        ))}
      </ul>
    </section>
  )
}

function Agenda({
  calendar,
  onOpen,
  onShowDay,
  dayDrop,
  dropping,
}: {
  calendar: Calendar
  onOpen: OpenWorkItem
  onShowDay: (day: Day) => void
  dayDrop: (day: Day) => DayDrop
  dropping: Day | null
}) {
  const days = calendar.days.filter((d) => d.entries.length > 0 || d.events.length > 0)
  if (days.length === 0) return <p className="text-muted-foreground text-sm">Nothing in {calendar.heading} with these filters.</p>
  return (
    <div className="flex flex-col gap-3" aria-label={calendar.heading}>
      {days.map(({ day, entries, events }) => (
        <div key={day} data-day={day} data-drop-target={dropping === day || undefined} className={`flex gap-3 rounded ${dropping === day ? 'bg-accent' : ''}`} {...dayDrop(day)}>
          <button
            type="button"
            aria-label={`Show ${formatDay(day, { weekday: 'long', month: 'long', day: 'numeric' })}`}
            className={`hover:bg-muted flex w-12 shrink-0 flex-col items-center rounded py-1 ${day === calendar.today ? 'bg-primary text-primary-foreground' : ''}`}
            onClick={() => onShowDay(day)}
          >
            <span className="text-xl leading-6 font-semibold">{Number(day.slice(8))}</span>
            <span className="text-xs">{formatDay(day, { weekday: 'short' })}</span>
          </button>
          <ul className="flex min-w-0 flex-1 flex-col gap-1">
            {events.map((entry) => (
              <EventRow key={entry.key} entry={entry} />
            ))}
            {entries.map((entry) => (
              <Row key={entry.key} entry={entry} onOpen={onOpen} />
            ))}
          </ul>
        </div>
      ))}
    </div>
  )
}

function DayDrawer({
  day,
  today,
  shown,
  onStep,
  onClose,
  onOpenDayView,
  onOpen,
  drop,
  dropping,
}: {
  day: Day
  today: Day
  /** The day's Work Items and Events; null when the day is outside the range on screen. */
  shown: CalendarDay | null
  onStep: (n: number) => void
  onClose: () => void
  /** Opens the day in the day view; not given in the day view itself. */
  onOpenDayView?: () => void
  onOpen: OpenWorkItem
  drop: DayDrop
  dropping: boolean
}) {
  const title = formatDay(day, { month: 'long', day: 'numeric', year: 'numeric' })
  return (
    <aside
      role="dialog"
      aria-label={title}
      data-drop-target={dropping || undefined}
      className={`bg-card border-border absolute inset-y-0 right-0 flex w-80 max-w-full flex-col border-l shadow-lg ${dropping ? 'bg-accent' : ''}`}
      {...drop}
    >
      <div className="border-border flex items-start gap-2 border-b px-3 py-2">
        <div className="min-w-0 flex-1">
          <div className="text-muted-foreground text-xs uppercase">{formatDay(day, { weekday: 'long' })}{day === today ? ' · today' : ''}</div>
          <div className="truncate font-semibold">{title}</div>
        </div>
        {onOpenDayView && (
          <button type="button" aria-label="Open in day view" title="Open in day view" className="hover:bg-muted rounded border px-2 text-xs leading-6" onClick={onOpenDayView}>
            Day
          </button>
        )}
        <button type="button" aria-label="Previous day" className="hover:bg-muted rounded border px-2" onClick={() => onStep(-1)}>
          ‹
        </button>
        <button type="button" aria-label="Next day" className="hover:bg-muted rounded border px-2" onClick={() => onStep(1)}>
          ›
        </button>
        <button type="button" aria-label="Close" className="hover:bg-muted rounded border px-2" onClick={onClose}>
          ✕
        </button>
      </div>
      <div className="min-h-0 flex-1 overflow-auto p-3">
        {shown === null ? (
          <p className="text-muted-foreground text-sm">Outside the range on screen.</p>
        ) : shown.entries.length === 0 && shown.events.length === 0 ? (
          <p className="text-muted-foreground text-sm">Nothing on this day with these filters.</p>
        ) : (
          <ul className="flex flex-col gap-1">
            {shown.events.map((entry) => (
              <EventRow key={entry.key} entry={entry} details />
            ))}
            {shown.entries.map((entry) => (
              <Row key={entry.key} entry={entry} onOpen={onOpen} />
            ))}
          </ul>
        )}
      </div>
    </aside>
  )
}
