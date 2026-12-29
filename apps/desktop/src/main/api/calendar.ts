import type { DesktopApi } from '../../shared/api'
import type { CalendarService } from '../calendarAccounts'
import type { WindowContext } from './context'

export function calendarApi({ windowId }: WindowContext, calendar: CalendarService): DesktopApi['calendar'] {
  return {
    accounts: () => calendar.accounts(),
    statuses: () => calendar.statuses(),
    events: (range) => calendar.events(range),
    refresh: () => calendar.refresh(),
    watch: async (on) => calendar.watch(windowId, on),
  }
}
