import { useEffect, useState } from 'react'
import { addDays, type Day, type ExternalCalendars } from '../../../shared/calendar'
import { latestOnly } from '../workspaceChanges'

const NONE: ExternalCalendars = { accounts: [], events: [], statuses: [] }

/**
 * The Calendar accounts' Events for the days on screen (Work Item 50), kept
 * current as the main process reports fetches and account changes on
 * `calendar.changed`, and asked again when the window comes back to the front.
 * While mounted, the window is watching, so accounts are polled.
 */
export function useExternalCalendars(start: Day, end: Day): ExternalCalendars {
  const [external, setExternal] = useState<ExternalCalendars>(NONE)
  const [refresh] = useState(() => {
    let range = { start, end }
    const run = latestOnly(async () => {
      // Local midnight at both ends, as UTC instants: the span the local days cover.
      const span = { start: new Date(`${range.start}T00:00`).toISOString(), end: new Date(`${addDays(range.end, 1)}T00:00`).toISOString() }
      const [accounts, feed] = await Promise.all([window.desktop.calendar.accounts(), window.desktop.calendar.events(span)])
      setExternal({ accounts, events: feed.events, statuses: feed.statuses })
    })
    return (next: { start: Day; end: Day }) => {
      range = next
      run()
    }
  })
  useEffect(() => {
    refresh({ start, end })
  }, [refresh, start, end])
  useEffect(() => {
    const again = () => refresh({ start, end })
    window.addEventListener('focus', again)
    const stop = window.desktop.on('calendar.changed', again)
    void window.desktop.calendar.watch(true)
    return () => {
      window.removeEventListener('focus', again)
      stop()
      void window.desktop.calendar.watch(false)
    }
    // The listeners read the latest range through `refresh`'s closure on each call above; resubscribing per range is needless.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [refresh])
  return external
}
