import ICAL from 'ical.js'
import { createDAVClient } from 'tsdav'
import type { CalendarAccount, ExternalEvent } from '../shared/calendarAccounts'

/** A span of time as UTC instants, `end` exclusive. */
export interface Range {
  start: string
  end: string
}

/** At most this many occurrences of one recurring event are expanded, so an endless rule can't hang the app. */
const MAX_OCCURRENCES = 2000

type IcalTime = InstanceType<typeof ICAL.Time>
type IcalEvent = InstanceType<typeof ICAL.Event>

/**
 * The events in iCalendar text that fall in `range`, one per occurrence of a
 * recurring event, with overridden occurrences (RECURRENCE-ID) and excluded
 * dates (EXDATE) applied. Timed values are converted through the feed's own
 * VTIMEZONE definitions; a zone the feed does not define is taken as this
 * machine's, as ical.js does.
 */
export function parseIcsEvents(text: string, range: Range, accountId: string): ExternalEvent[] {
  const root = new ICAL.Component(ICAL.parse(text))
  // Zones the feed carries, so TZID references resolve.
  for (const zone of root.getAllSubcomponents('vtimezone')) {
    const tzid = zone.getFirstPropertyValue('tzid')
    if (typeof tzid === 'string' && !ICAL.TimezoneService.has(tzid)) ICAL.TimezoneService.register(new ICAL.Timezone({ component: zone, tzid }))
  }
  const masters: IcalEvent[] = []
  const exceptions: IcalEvent[] = []
  for (const component of root.getAllSubcomponents('vevent')) {
    const event = new ICAL.Event(component, { strictExceptions: false })
    if (event.isRecurrenceException()) exceptions.push(event)
    else masters.push(event)
  }
  for (const exception of exceptions) {
    const master = masters.find((m) => m.uid === exception.uid)
    if (master) master.relateException(exception)
  }

  const from = new Date(range.start)
  const to = new Date(range.end)
  const events: ExternalEvent[] = []
  const seen = new Set<string>()
  const add = (event: ExternalEvent) => {
    if (seen.has(event.id)) return
    seen.add(event.id)
    events.push(event)
  }

  for (const master of masters) {
    if (!master.startDate) continue
    if (!master.isRecurring()) {
      const one = occurrence(master, master.startDate, master.endDate, accountId, from, to)
      if (one) add(one)
      continue
    }
    const iterator = master.iterator()
    let count = 0
    let next: IcalTime | null
    while ((next = iterator.next()) && count++ < MAX_OCCURRENCES) {
      const details = master.getOccurrenceDetails(next)
      if (details.startDate.toJSDate() >= to && !details.startDate.isDate) break
      const one = occurrence(details.item, details.startDate, details.endDate, accountId, from, to, next)
      if (one) add(one)
      // All-day recurrences compare by day; a start past the range ends the walk too.
      else if (details.startDate.toJSDate() >= to) break
    }
  }
  // Exceptions whose master isn't in the feed (or that moved outside its rule) still count once.
  for (const exception of exceptions) {
    if (masters.some((m) => m.uid === exception.uid) || !exception.startDate) continue
    const one = occurrence(exception, exception.startDate, exception.endDate, accountId, from, to, exception.recurrenceId)
    if (one) add(one)
  }
  return events.sort((a, b) => (a.start < b.start ? -1 : a.start > b.start ? 1 : a.title.localeCompare(b.title)))
}

/** One occurrence as an ExternalEvent, or null when it lies outside `[from, to)`. */
function occurrence(
  event: IcalEvent,
  startTime: IcalTime,
  endTime: IcalTime | null | undefined,
  accountId: string,
  from: Date,
  to: Date,
  recurrence?: IcalTime,
): ExternalEvent | null {
  const allDay = startTime.isDate
  const start = startTime.toJSDate()
  let end = endTime ? endTime.toJSDate() : null
  // No DTEND: an all-day event lasts the day; a timed one has no duration.
  if (!end || end <= start) end = allDay ? addDays(start, 1) : start
  // An all-day event's days are calendar days; compare them as the local days they are.
  if (start >= to || end <= from) {
    // A zero-length timed event at exactly `from` still counts.
    if (!(end.getTime() === start.getTime() && start >= from && start < to)) return null
  }
  const occurrenceKey = recurrence ? recurrence.toString() : ''
  return {
    id: `${event.uid}${occurrenceKey ? `@${occurrenceKey}` : ''}`,
    accountId,
    title: event.summary?.trim() || '(No title)',
    allDay,
    start: allDay ? dayOf(startTime) : start.toISOString(),
    end: allDay ? dayOf(endTime && endTime.toJSDate() > start ? endTime : plusOneDay(startTime)) : end.toISOString(),
    ...(event.location ? { location: event.location } : {}),
    ...(event.description ? { description: event.description } : {}),
  }
}

function dayOf(time: IcalTime): string {
  const pad = (n: number) => String(n).padStart(2, '0')
  return `${time.year}-${pad(time.month)}-${pad(time.day)}`
}

function plusOneDay(time: IcalTime): IcalTime {
  const next = time.clone()
  next.addDuration(ICAL.Duration.fromSeconds(86400))
  return next
}

function addDays(date: Date, days: number): Date {
  return new Date(date.getTime() + days * 86_400_000)
}

/** Fetches an ICS feed's text; a non-2xx answer is an error naming the status. */
export async function fetchIcs(url: string, fetchFn: typeof fetch = fetch): Promise<string> {
  const response = await fetchFn(url, { headers: { Accept: 'text/calendar, */*;q=0.5' }, redirect: 'follow' })
  if (!response.ok) throw new Error(`The feed answered ${response.status} ${response.statusText}`.trim())
  const text = await response.text()
  if (!/BEGIN:VCALENDAR/i.test(text)) throw new Error('The URL did not return a calendar (no BEGIN:VCALENDAR)')
  return text
}

/**
 * Discovers the calendars of a CalDAV account (Basic auth, as iCloud's
 * app-specific passwords use) and fetches their events in `range` as the
 * iCalendar text of each object, concatenated per calendar.
 */
export async function fetchCalDavIcs(account: CalendarAccount, password: string, range: Range): Promise<string[]> {
  const client = await createDAVClient({
    serverUrl: account.url,
    credentials: { username: account.username ?? '', password },
    authMethod: 'Basic',
    defaultAccountType: 'caldav',
  })
  const calendars = await client.fetchCalendars()
  const withEvents = calendars.filter((calendar) => !calendar.components || calendar.components.includes('VEVENT'))
  const texts: string[] = []
  for (const calendar of withEvents) {
    const objects = await client.fetchCalendarObjects({ calendar, timeRange: { start: range.start, end: range.end } })
    for (const object of objects) if (typeof object.data === 'string' && object.data.trim()) texts.push(object.data)
  }
  return texts
}

/** The events of one account in `range`, by its kind. Throws a readable error when the fetch or the parse fails. */
export async function fetchAccountEvents(account: CalendarAccount, secret: string | undefined, range: Range): Promise<ExternalEvent[]> {
  try {
    if (account.kind === 'ics') return parseIcsEvents(await fetchIcs(account.url), range, account.id)
    if (secret === undefined) throw new Error('No password is stored for this account')
    const texts = await fetchCalDavIcs(account, secret, range)
    return texts.flatMap((text) => parseIcsEvents(text, range, account.id))
  } catch (error) {
    throw new Error(messageOf(error))
  }
}

/** A message a person can act on: tsdav and fetch failures come as Errors with various shapes. */
function messageOf(error: unknown): string {
  if (error instanceof Error) {
    const cause = (error as Error & { cause?: { code?: string; message?: string } }).cause
    if (cause?.code) return `${error.message} (${cause.code})`
    return error.message || 'Unknown error'
  }
  if (typeof error === 'string') return error
  return 'Unknown error'
}
