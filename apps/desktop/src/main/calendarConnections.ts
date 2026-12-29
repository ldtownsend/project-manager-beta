import { ACCOUNT_COLORS, type AccountColor, type CalendarAccountInput } from '../shared/calendarAccounts'
import { calendarConnection, calendarConnectionStatus, type Connection, type ConnectionInput, type ConnectionSave } from '../shared/connections'
import type { CalendarService } from './calendarAccounts'
import type { ConnectionHandler } from './connections'

/** A Connection's input as the Calendar service takes it; the colour defaults to the first swatch. */
export function calendarAccountInput(input: ConnectionInput): CalendarAccountInput {
  const { url = '', username, clientId, color } = input.fields
  return {
    ...(input.id ? { id: input.id } : {}),
    name: input.name,
    color: (ACCOUNT_COLORS as readonly string[]).includes(color ?? '') ? (color as AccountColor) : ACCOUNT_COLORS[0],
    kind: input.kind as CalendarAccountInput['kind'],
    url,
    ...(username !== undefined ? { username } : {}),
    ...(clientId !== undefined ? { clientId } : {}),
    ...(input.secret !== undefined ? { secret: input.secret } : {}),
  }
}

/**
 * Calendar accounts as Connections (Work Item 165): the records, the fetch
 * and the cache stay in the Calendar service; this maps them. A new Google
 * account's follow-up is its sign-in, in the browser.
 */
export function calendarConnections(calendar: CalendarService): ConnectionHandler {
  async function list(): Promise<Connection[]> {
    const [accounts, statuses] = await Promise.all([calendar.accounts(), calendar.statuses()])
    const byId = new Map(statuses.map((status) => [status.id, status]))
    return accounts.map((account) => calendarConnection(account, byId.get(account.id) ?? { id: account.id, state: 'never', events: 0 }))
  }
  return {
    feature: 'calendar',
    kinds: ['ics', 'caldav', 'google'],
    list,
    async save(input): Promise<ConnectionSave> {
      const saved = await calendar.saveAccount(calendarAccountInput(input))
      if (saved.status === 'rejected') return saved
      const status = (await calendar.statuses()).find((each) => each.id === saved.account.id) ?? { id: saved.account.id, state: 'never' as const, events: 0 }
      const connection = calendarConnection(saved.account, status)
      return { status: 'saved', connection, ...(saved.account.kind === 'google' && !saved.account.signedIn ? { followUp: 'signIn' } : {}) }
    },
    async test(id) {
      await calendar.refreshAccount(id)
      const status = (await calendar.statuses()).find((each) => each.id === id)
      return status ? calendarConnectionStatus(status) : { state: 'failing', summary: 'Gone', error: 'That account is gone.' }
    },
    remove: (id) => calendar.removeAccount(id),
    async act(id, action) {
      if (action !== 'signIn') return { status: 'failed', error: `A Calendar account has no action ${action}.` }
      const result = await calendar.signIn(id)
      return result.status === 'signed-in' ? { status: 'done' } : { status: 'failed', error: result.error }
    },
  }
}
