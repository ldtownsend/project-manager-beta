/**
 * Calendar accounts (Work Item 49): external calendars the Calendar shows
 * read-only beside Work Items. An account is per machine, kept in the app's
 * userData folder with the other machine state and never in a Workspace. Its
 * secrets (an ICS URL's token lives in the URL; a CalDAV password; a Google
 * OAuth client secret and refresh token) are stored encrypted by Electron's
 * safeStorage and never leave the main process.
 */

export const ACCOUNT_KINDS = ['ics', 'caldav', 'google'] as const
export type AccountKind = (typeof ACCOUNT_KINDS)[number]

export const ACCOUNT_KIND_LABEL: Record<AccountKind, string> = { ics: 'ICS URL', caldav: 'CalDAV', google: 'Google' }

/** The swatches an account may be shown in: Tailwind colour names, so the Calendar can build literal classes from them. */
export const ACCOUNT_COLORS = ['emerald', 'amber', 'rose', 'cyan', 'fuchsia', 'lime', 'indigo', 'stone'] as const
export type AccountColor = (typeof ACCOUNT_COLORS)[number]

/** An account as the page sees it: everything but its secret. */
export interface CalendarAccount {
  id: string
  name: string
  color: AccountColor
  kind: AccountKind
  /** The feed's URL (`ics`), or the CalDAV server to discover calendars from (`caldav`, e.g. `https://caldav.icloud.com/`); empty for Google. */
  url: string
  /** CalDAV only: the user name, usually the account's email address. */
  username?: string
  /** Google only (Work Item 51): the OAuth client's ID, from the user's own Google Cloud project. */
  clientId?: string
  /** Google only: the address signed in with, once signed in. */
  email?: string
  /** Whether a secret is stored for it: a CalDAV password, or a Google OAuth client secret. */
  hasSecret: boolean
  /** Google only: whether a sign-in (a refresh token) is stored. It may still have expired. */
  signedIn?: boolean
}

/**
 * What the Settings form sends: a new account without `id`, or changes to one.
 * `secret` undefined keeps the stored secret, null clears it, a string replaces it.
 */
export interface CalendarAccountInput {
  id?: string
  name: string
  color: AccountColor
  kind: AccountKind
  url: string
  username?: string
  /** Google only. */
  clientId?: string
  secret?: string | null
}

export type CalendarAccountSave = { status: 'saved'; account: CalendarAccount } | { status: 'rejected'; problems: string[] }

/** How an account's last fetch went; `events` counts what the cache holds for it. */
export interface AccountStatus {
  id: string
  state: 'never' | 'loading' | 'loaded' | 'failed'
  /** Why the last fetch failed, for a callout; kept while a later fetch is loading. */
  error?: string
  /** When the events were last fetched successfully, ISO. */
  fetchedAt?: string
  events: number
  /** Google only: the sign-in is missing, expired or revoked, so nothing loads until the user signs in again. */
  signInNeeded?: boolean
}

/** How a Google sign-in in the browser ended. */
export type GoogleSignInResult = { status: 'signed-in'; email?: string } | { status: 'failed'; error: string }

/**
 * One occurrence of an external event, read-only. All-day events carry days
 * (`end` exclusive, as iCalendar has it: a one-day event ends the next day);
 * timed ones carry UTC instants, so the Calendar lands them on the right
 * local day and time wherever the machine is.
 */
export interface ExternalEvent {
  /** Unique within the account: the event's UID plus its occurrence. */
  id: string
  accountId: string
  title: string
  allDay: boolean
  start: string
  end: string
  location?: string
  description?: string
}

/** The Calendar's external feed: events in a range, and how each account is doing. */
export interface CalendarFeed {
  events: ExternalEvent[]
  statuses: AccountStatus[]
}

/** Where secrets go on this machine, for the Settings view to say so when it is nowhere safe. */
export interface SecretsInfo {
  /** False when the OS keychain can't be used: a secret can't be saved then. */
  available: boolean
  /** Electron's storage backend; `basic_text` (Linux without a keyring) is plain text and reported, never silently used. */
  backend: string
}

const MAX_NAME = 60

/** `webcal:` is what calendar apps hand out for an ICS feed; it is https underneath. */
export function normalizeFeedUrl(url: string): string {
  return url.trim().replace(/^webcal:\/\//i, 'https://').replace(/^webcals:\/\//i, 'https://')
}

/** Why an account can't be saved as given; empty when it can. */
export function checkAccountInput(input: CalendarAccountInput, { adding }: { adding: boolean }): string[] {
  const problems: string[] = []
  const name = input.name.trim()
  if (!name) problems.push('A name is needed.')
  else if (name.length > MAX_NAME) problems.push(`The name must be at most ${MAX_NAME} characters.`)
  if (!(ACCOUNT_KINDS as readonly string[]).includes(input.kind)) problems.push('The type must be ICS URL, CalDAV or Google.')
  if (!(ACCOUNT_COLORS as readonly string[]).includes(input.color)) problems.push('The colour must be one of the swatches.')
  if (input.kind === 'google') {
    if (!input.clientId?.trim()) problems.push('Google needs an OAuth client ID.')
    else if (/\s/.test(input.clientId.trim())) problems.push('The OAuth client ID has no spaces.')
    return problems
  }
  const url = normalizeFeedUrl(input.url)
  let parsed: URL | null = null
  try {
    parsed = new URL(url)
  } catch {
    parsed = null
  }
  if (!parsed || !/^https?:$/.test(parsed.protocol)) problems.push('The URL must start with http://, https:// or webcal://.')
  if (input.kind === 'caldav') {
    if (!input.username?.trim()) problems.push('CalDAV needs a user name.')
    if (adding && !input.secret) problems.push('CalDAV needs a password.')
  }
  return problems
}

/** The input as the account will be stored: trimmed, the URL normalized. */
export function tidyAccountInput(input: CalendarAccountInput): CalendarAccountInput {
  return {
    ...input,
    name: input.name.trim(),
    url: input.kind === 'google' ? '' : normalizeFeedUrl(input.url),
    username: input.kind === 'caldav' ? input.username?.trim() || undefined : undefined,
    clientId: input.kind === 'google' ? input.clientId?.trim() : undefined,
  }
}

/** The status shown for an account that has never been fetched. */
export function neverFetched(id: string): AccountStatus {
  return { id, state: 'never', events: 0 }
}

/** A one-line summary of an account's status for the Settings list. */
export function statusText(status: AccountStatus): string {
  switch (status.state) {
    case 'never':
      return 'Not loaded yet'
    case 'loading':
      return status.fetchedAt ? `${plural(status.events, 'event')}, refreshing…` : 'Loading…'
    case 'loaded':
      return plural(status.events, 'event')
    case 'failed':
      if (status.signInNeeded) return status.fetchedAt ? `${plural(status.events, 'event')} (signed out)` : 'Signed out'
      return status.fetchedAt ? `${plural(status.events, 'event')} (last fetch failed)` : 'Not loaded'
  }
}

function plural(count: number, noun: string): string {
  return `${count} ${noun}${count === 1 ? '' : 's'}`
}
