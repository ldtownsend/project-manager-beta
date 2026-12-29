/**
 * The title bar's clock (Work Item 191) and timer (Work Item 197): their
 * settings, how they show the time, and the timer's arithmetic. Shared, so
 * main shape-checks the stored settings with the same defaults the renderer
 * shows. The clock is handed the time to show (`now`), so tests pin it.
 */

export type ClockPosition = 'left' | 'right' | 'hidden'

export interface ClockSettings {
  /** Left beside the "Open anything" box, right before the gear, or not shown. */
  position: ClockPosition
  /** `14:05:09` rather than `14:05`. */
  seconds: boolean
  /** `2:05 PM` rather than `14:05`. */
  hour12: boolean
  /** The date beside the time (Work Item 192). */
  date: boolean
  /** How the date shows. */
  dateFormat: DateFormat
  /** The time zones shown side by side (Work Item 193), in order; at least one. */
  zones: ClockZone[]
}

/**
 * A time zone the clock shows (Work Item 193): an IANA zone, so daylight
 * saving is right, or `local` for whatever zone the machine is in. `label` is
 * the user's, kept apart from the zone (CT holds all year where CST and CDT
 * change); `''` takes the zone's default label.
 */
export interface ClockZone {
  zone: string
  label: string
}

export const LOCAL_ZONE = 'local'

/** The longest label kept. */
export const MAX_ZONE_LABEL = 12

/** The date formats the Clock section offers (Work Item 192), each named by how it shows Thursday, 24 December 2026. */
export type DateFormat = 'weekday' | 'month-day-year' | 'month/day/year' | 'day/month/year' | 'iso'

export const DATE_FORMATS: readonly DateFormat[] = ['weekday', 'month-day-year', 'month/day/year', 'day/month/year', 'iso']

export const CLOCK_POSITIONS: readonly ClockPosition[] = ['left', 'right', 'hidden']

export const DEFAULT_CLOCK_SETTINGS: ClockSettings = {
  position: 'left',
  seconds: false,
  hour12: false,
  date: false,
  dateFormat: 'weekday',
  zones: [{ zone: LOCAL_ZONE, label: '' }],
}

/** Stored clock settings, shape-checked: anything missing or of the wrong kind takes its default. */
export function clockSettings(value: unknown): ClockSettings {
  const stored = value && typeof value === 'object' && !Array.isArray(value) ? (value as Record<string, unknown>) : {}
  return {
    position: CLOCK_POSITIONS.includes(stored.position as ClockPosition) ? (stored.position as ClockPosition) : DEFAULT_CLOCK_SETTINGS.position,
    seconds: typeof stored.seconds === 'boolean' ? stored.seconds : DEFAULT_CLOCK_SETTINGS.seconds,
    hour12: typeof stored.hour12 === 'boolean' ? stored.hour12 : DEFAULT_CLOCK_SETTINGS.hour12,
    date: typeof stored.date === 'boolean' ? stored.date : DEFAULT_CLOCK_SETTINGS.date,
    dateFormat: DATE_FORMATS.includes(stored.dateFormat as DateFormat) ? (stored.dateFormat as DateFormat) : DEFAULT_CLOCK_SETTINGS.dateFormat,
    zones: clockZones(stored.zones),
  }
}

/** Stored zones, shape-checked: unknown zones and repeats dropped, labels trimmed and cut short; the local zone alone when none is left. */
function clockZones(value: unknown): ClockZone[] {
  const zones: ClockZone[] = []
  for (const entry of Array.isArray(value) ? value : []) {
    if (!entry || typeof entry !== 'object') continue
    const { zone, label } = entry as Record<string, unknown>
    if (typeof zone !== 'string' || !(zone === LOCAL_ZONE || isTimeZone(zone)) || zones.some((z) => z.zone === zone)) continue
    zones.push({ zone, label: typeof label === 'string' ? label.trim().slice(0, MAX_ZONE_LABEL) : '' })
  }
  return zones.length > 0 ? zones : DEFAULT_CLOCK_SETTINGS.zones.map((zone) => ({ ...zone }))
}

/** Whether `zone` is an IANA time zone this machine knows. */
export function isTimeZone(zone: string): boolean {
  try {
    new Intl.DateTimeFormat('en-US', { timeZone: zone })
    return true
  } catch {
    return false
  }
}

/** The zones offered when adding one: every IANA zone this machine knows, with UTC, which the list leaves out. */
export function knownTimeZones(): string[] {
  const zones = typeof Intl.supportedValuesOf === 'function' ? Intl.supportedValuesOf('timeZone') : []
  return zones.includes('UTC') ? zones : ['UTC', ...zones]
}

/** The machine's IANA zone. */
export function localTimeZone(): string {
  return Intl.DateTimeFormat().resolvedOptions().timeZone
}

/** The IANA zone an entry stands for: the machine's, for `local`. */
export function resolveZone(zone: string): string {
  return zone === LOCAL_ZONE ? localTimeZone() : zone
}

/** Short labels for common zones (Work Item 193); they hold all year, where CST and CDT change. */
const SHORT_LABELS: Record<string, string> = {
  'America/New_York': 'ET',
  'America/Detroit': 'ET',
  'America/Toronto': 'ET',
  'America/Chicago': 'CT',
  'America/Winnipeg': 'CT',
  'America/Denver': 'MT',
  'America/Phoenix': 'MT',
  'America/Edmonton': 'MT',
  'America/Los_Angeles': 'PT',
  'America/Vancouver': 'PT',
  'America/Anchorage': 'AKT',
  'Pacific/Honolulu': 'HT',
  UTC: 'UTC',
  'Etc/UTC': 'UTC',
  GMT: 'UTC',
  'Etc/GMT': 'UTC',
}

/** A zone's label unless the user gave one: its short label, else its city (`Asia/Tokyo` is Tokyo). */
export function defaultZoneLabel(zone: string): string {
  return SHORT_LABELS[zone] ?? zone.split('/').pop()!.replace(/_/g, ' ')
}

/** The label the clock shows for an entry. */
export function zoneLabel(entry: ClockZone): string {
  return entry.label || defaultZoneLabel(resolveZone(entry.zone))
}

/** A wall-clock reading: month 1–12, hours 0–23. */
interface WallTime {
  year: number
  month: number
  day: number
  hours: number
  minutes: number
  seconds: number
}

const zoneFormats = new Map<string, Intl.DateTimeFormat>()

/** `now` on the wall clocks of `zone`, an IANA zone or `local`. */
function wallTime(now: Date, zone: string): WallTime {
  if (zone === LOCAL_ZONE) {
    return { year: now.getFullYear(), month: now.getMonth() + 1, day: now.getDate(), hours: now.getHours(), minutes: now.getMinutes(), seconds: now.getSeconds() }
  }
  let format = zoneFormats.get(zone)
  if (!format) {
    format = new Intl.DateTimeFormat('en-US', {
      timeZone: zone,
      hourCycle: 'h23',
      year: 'numeric',
      month: 'numeric',
      day: 'numeric',
      hour: 'numeric',
      minute: 'numeric',
      second: 'numeric',
    })
    zoneFormats.set(zone, format)
  }
  const parts = Object.fromEntries(format.formatToParts(now).map((p) => [p.type, p.value]))
  return {
    year: Number(parts.year),
    month: Number(parts.month),
    day: Number(parts.day),
    hours: Number(parts.hour) % 24,
    minutes: Number(parts.minute),
    seconds: Number(parts.second),
  }
}

/** One zone as the clock reads it: its label, its time, and how many days it is ahead of (+) or behind (−) the local date. */
export interface ZoneReading {
  zone: string
  label: string
  time: string
  dayOffset: number
}

/**
 * Every zone the clock shows, in order. `local` is the zone whose date the
 * others are marked against: the machine's, unless a test pins one.
 */
export function zoneReadings(now: Date, settings: Pick<ClockSettings, 'seconds' | 'hour12' | 'zones'>, local = LOCAL_ZONE): ZoneReading[] {
  const today = wallTime(now, local)
  const localDay = Date.UTC(today.year, today.month - 1, today.day)
  return settings.zones.map((entry) => {
    const wall = wallTime(now, entry.zone)
    return {
      zone: resolveZone(entry.zone),
      label: zoneLabel(entry),
      time: formatWallTime(wall, settings),
      dayOffset: Math.round((Date.UTC(wall.year, wall.month - 1, wall.day) - localDay) / 86_400_000),
    }
  })
}

/** A day offset as the clock marks it: `+1`, `−1`, or nothing on the local date. */
export function dayMark(offset: number): string {
  return offset === 0 ? '' : offset > 0 ? `+${offset}` : `−${-offset}`
}

const WEEKDAYS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat']
const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec']

/**
 * `now`'s local date in `format`: `Thu, Dec 24`, `Dec 24, 2026`, `12/24/2026`,
 * `24/12/2026` or `2026-12-24`. English names whatever the system's language,
 * as the rest of the app is in English.
 */
export function formatDate(now: Date, format: DateFormat): string {
  const pad = (n: number) => String(n).padStart(2, '0')
  const [year, month, day] = [now.getFullYear(), now.getMonth(), now.getDate()]
  if (format === 'weekday') return `${WEEKDAYS[now.getDay()]}, ${MONTHS[month]} ${day}`
  if (format === 'month-day-year') return `${MONTHS[month]} ${day}, ${year}`
  if (format === 'month/day/year') return `${pad(month + 1)}/${pad(day)}/${year}`
  if (format === 'day/month/year') return `${pad(day)}/${pad(month + 1)}/${year}`
  return `${year}-${pad(month + 1)}-${pad(day)}`
}

/**
 * What the clock shows: the local date when it is on, then each zone's time.
 * The local zone alone shows no label, as a plain clock; otherwise each time
 * has its label, and a zone on another day than the local date is marked
 * (`UTC 04:51 +1`).
 */
export function clockText(now: Date, settings: Omit<ClockSettings, 'position'>, local = LOCAL_ZONE): string {
  const readings = zoneReadings(now, settings, local)
  const plain = settings.zones.length === 1 && settings.zones[0]!.zone === LOCAL_ZONE
  const times = plain
    ? readings[0]!.time
    : readings.map((reading) => [reading.label, reading.time, dayMark(reading.dayOffset)].filter(Boolean).join(' ')).join('   ')
  return settings.date ? `${formatDate(now, settings.dateFormat)}  ${times}` : times
}

/** Every zone on a line of its own, with its IANA name: the clock's tooltip, which shows zones the title bar has no room for. */
export function clockTooltip(now: Date, settings: Omit<ClockSettings, 'position'>, local = LOCAL_ZONE): string {
  const lines = zoneReadings(now, settings, local).map((reading) =>
    [`${reading.label} (${reading.zone})`, reading.time, dayMark(reading.dayOffset)].filter(Boolean).join('  '),
  )
  return [formatDate(now, settings.dateFormat), ...lines].join('\n')
}

/** `now` in local time as the clock shows it: `14:05`, `14:05:09`, `2:05 PM` or `2:05:09 PM`. */
export function formatClock(now: Date, settings: Pick<ClockSettings, 'seconds' | 'hour12'>): string {
  return formatWallTime(wallTime(now, LOCAL_ZONE), settings)
}

function formatWallTime({ hours, minutes, seconds: secs }: WallTime, { seconds, hour12 }: Pick<ClockSettings, 'seconds' | 'hour12'>): string {
  const pad = (n: number) => String(n).padStart(2, '0')
  const rest = seconds ? `:${pad(minutes)}:${pad(secs)}` : `:${pad(minutes)}`
  if (!hour12) return `${pad(hours)}${rest}`
  return `${hours % 12 === 0 ? 12 : hours % 12}${rest} ${hours < 12 ? 'AM' : 'PM'}`
}

/** How long until the clock's next change after `now`: the next second, or the next minute. */
export function msToNextTick(now: Date, seconds: boolean): number {
  const intoSecond = now.getMilliseconds()
  return seconds ? 1000 - intoSecond : (60 - now.getSeconds()) * 1000 - intoSecond
}

/**
 * The timer (Work Item 197): a stopwatch kept as when it last started and
 * what it had counted before, not as a count of ticks, so it is right
 * whenever it is read: after the window was in the background, where ticks
 * are slowed, and after the computer slept. Times are epoch milliseconds.
 */
export type TimerState = { status: 'idle' } | { status: 'running'; startedAt: number; before: number } | { status: 'paused'; elapsed: number }

export const IDLE_TIMER: TimerState = { status: 'idle' }

export function startTimer(timer: TimerState, now: number): TimerState {
  if (timer.status === 'running') return timer
  return { status: 'running', startedAt: now, before: timer.status === 'paused' ? timer.elapsed : 0 }
}

export function pauseTimer(timer: TimerState, now: number): TimerState {
  return timer.status === 'running' ? { status: 'paused', elapsed: timerElapsed(timer, now) } : timer
}

/** Milliseconds counted by `now`. A clock set back never makes it count down. */
export function timerElapsed(timer: TimerState, now: number): number {
  if (timer.status === 'idle') return 0
  if (timer.status === 'paused') return timer.elapsed
  return timer.before + Math.max(0, now - timer.startedAt)
}

/** Elapsed time as the timer shows it: `0:00:00`, hours unpadded. */
export function formatElapsed(ms: number): string {
  const total = Math.floor(ms / 1000)
  const pad = (n: number) => String(n).padStart(2, '0')
  return `${Math.floor(total / 3600)}:${pad(Math.floor(total / 60) % 60)}:${pad(total % 60)}`
}

/** What a timer started from the Calendar times (Work Item 204): a Work Item, by its file, or an Event. */
export type TimerSubject = { kind: 'workItem'; path: string; id: number; title: string } | { kind: 'event'; title: string }

/** The title bar's timer and what it times, if anything: one per window. */
export interface TitleBarTimerState {
  timer: TimerState
  subject?: TimerSubject
}

export const IDLE_TITLE_BAR_TIMER: TitleBarTimerState = { timer: IDLE_TIMER }

/** A timer on `subject`, from zero: it replaces whatever was running. */
export function timeSubject(subject: TimerSubject, now: number): TitleBarTimerState {
  return { timer: startTimer(IDLE_TIMER, now), subject }
}

/** The label beside the elapsed time: the Work Item's or Event's title. */
export function subjectLabel(subject: TimerSubject): string {
  return subject.kind === 'workItem' ? `#${subject.id} ${subject.title}` : subject.title
}

/** The label's tooltip, saying which kind of thing is timed. */
export function subjectTooltip(subject: TimerSubject): string {
  return subject.kind === 'workItem' ? `Timing Work Item #${subject.id}, “${subject.title}”` : `Timing the Event “${subject.title}”`
}
