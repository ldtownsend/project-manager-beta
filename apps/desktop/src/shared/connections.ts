import { ACCOUNT_COLORS, type AccountStatus, type CalendarAccount, statusText } from './calendarAccounts'

/**
 * Connections (Work Item 165, Feature 156): the accounts, keys and sign-ins
 * the app's features use, in one model. A Connection has a kind, a name, its
 * non-secret fields, a status, secrets in safeStorage that never reach the
 * page, and the feature that owns its kind. The Connections page lists every
 * Connection grouped by feature; a feature's own page shows the same list
 * filtered to its kinds. A new kind is one declaration in `CONNECTION_KINDS`
 * plus a main-process handler; no second form or store. The first kinds are
 * the Calendar accounts; Azure Speech is the second (Work Item 167).
 */

export type ConnectionFeature = 'calendar' | 'readAloud'

export interface ConnectionFeatureInfo {
  id: ConnectionFeature
  /** The group's heading on the Connections page. */
  title: string
  /** What one Connection of this feature is called: "Add <noun>", "New <noun>". */
  noun: string
  /** What checking a Connection is called on its row: for a calendar "Refresh", since it fetches events; for Azure Speech "Check", apart from Read aloud's own Test, which speaks. */
  testLabel: string
}

export const CONNECTION_FEATURES: readonly ConnectionFeatureInfo[] = [
  { id: 'calendar', title: 'Calendar', noun: 'Calendar account', testLabel: 'Refresh' },
  { id: 'readAloud', title: 'Read aloud', noun: 'Azure Speech connection', testLabel: 'Check' },
]

export type ConnectionKind = 'ics' | 'caldav' | 'google' | 'azure-speech'

/** A non-secret field of a kind, as its form shows it. Values are strings; `color` is one of `ACCOUNT_COLORS`. */
export interface ConnectionField {
  key: string
  label: string
  type?: 'text' | 'color'
  placeholder?: string
  required?: boolean
}

/** A kind's secret: how its field is labelled, and whether adding needs one. */
export interface ConnectionSecret {
  label: string
  /** The label once a secret is stored, when leaving the field empty keeps it. */
  keepLabel: string
  requiredToAdd: boolean
}

export interface ConnectionKindDeclaration {
  kind: ConnectionKind
  label: string
  feature: ConnectionFeature
  /** A line above the fields saying what the kind needs. */
  intro?: string
  fields: ConnectionField[]
  secret?: ConnectionSecret
  /** One per machine: Add is offered only while there is none. */
  single?: true
  /** The Connection's name, when a kind has one and the form asks for none: "Azure Speech". */
  fixedName?: string
}

const COLOR_FIELD: ConnectionField = { key: 'color', label: 'Colour', type: 'color' }

export const CONNECTION_KINDS: readonly ConnectionKindDeclaration[] = [
  {
    kind: 'ics',
    label: 'ICS URL',
    feature: 'calendar',
    fields: [
      { key: 'url', label: 'Feed URL', placeholder: 'https://calendar.google.com/calendar/ical/…/basic.ics', required: true },
      COLOR_FIELD,
    ],
  },
  {
    kind: 'caldav',
    label: 'CalDAV',
    feature: 'calendar',
    fields: [
      { key: 'url', label: 'Server URL', placeholder: 'https://caldav.icloud.com/', required: true },
      { key: 'username', label: 'User name', required: true },
      COLOR_FIELD,
    ],
    secret: { label: 'Password (an app-specific password for iCloud)', keepLabel: 'Password (leave empty to keep)', requiredToAdd: true },
  },
  {
    kind: 'google',
    label: 'Google',
    feature: 'calendar',
    intro:
      'Uses an OAuth client of type Desktop app from your own Google Cloud project, with the Google Calendar API turned on. The app only reads your calendars.',
    fields: [{ key: 'clientId', label: 'OAuth client ID', placeholder: '…apps.googleusercontent.com', required: true }, COLOR_FIELD],
    secret: { label: 'OAuth client secret', keepLabel: 'OAuth client secret (leave empty to keep)', requiredToAdd: false },
  },
  // Azure Speech (Work Item 167): Read aloud's cloud voice, one per machine. The key is tried against Azure before it is stored.
  {
    kind: 'azure-speech',
    label: 'Azure Speech',
    feature: 'readAloud',
    intro: 'Connect Azure Speech with a key and its region, from a Speech resource in the Azure portal, under Keys and Endpoint.',
    fields: [{ key: 'region', label: 'Region', placeholder: 'eastus', required: true }],
    secret: { label: 'Key', keepLabel: 'Key (leave empty to keep)', requiredToAdd: true },
    single: true,
    fixedName: 'Azure Speech',
  },
]

/** The one Azure Speech Connection's id: there is at most one per machine. */
export const AZURE_SPEECH_CONNECTION_ID = 'azure-speech'

/** How a Connection's last check went: never checked, checking, ok, or failing with its error. */
export interface ConnectionStatus {
  state: 'never' | 'checking' | 'ok' | 'failing'
  /** One line for the row: "2 events", "Not loaded yet", "Connected". */
  summary: string
  error?: string
}

/** Something a Connection offers besides Edit, Test and Remove: a Google account's Sign in. */
export interface ConnectionAction {
  id: string
  label: string
  /** What the row says while it runs. */
  pending: string
}

/** A Connection as the page sees it: everything but its secret. */
export interface Connection {
  id: string
  kind: ConnectionKind
  feature: ConnectionFeature
  name: string
  fields: Record<string, string>
  hasSecret: boolean
  /** One line under the name: the URL, or the address signed in with. */
  detail?: string
  status: ConnectionStatus
  actions: ConnectionAction[]
}

/**
 * What the form sends: a new Connection without `id`, or changes to one.
 * `secret` undefined keeps the stored secret, null clears it, a string replaces it.
 */
export interface ConnectionInput {
  id?: string
  kind: ConnectionKind
  name: string
  fields: Record<string, string>
  secret?: string | null
}

export type ConnectionSave =
  | {
      status: 'saved'
      connection: Connection
      /** An action to run straight away: a new Google account signs in. */
      followUp?: string
    }
  | { status: 'rejected'; problems: string[] }

export type ConnectionActionResult = { status: 'done' } | { status: 'failed'; error: string }

export function connectionFeature(id: ConnectionFeature, features: readonly ConnectionFeatureInfo[] = CONNECTION_FEATURES): ConnectionFeatureInfo {
  return features.find((feature) => feature.id === id) ?? { id, title: id, noun: 'connection', testLabel: 'Test' }
}

export function connectionKind(kind: string, kinds: readonly ConnectionKindDeclaration[] = CONNECTION_KINDS): ConnectionKindDeclaration | undefined {
  return kinds.find((each) => each.kind === kind)
}

/** The kinds a feature owns, in declaration order: the choices its form offers. */
export function kindsOf(feature: ConnectionFeature, kinds: readonly ConnectionKindDeclaration[] = CONNECTION_KINDS): ConnectionKindDeclaration[] {
  return kinds.filter((each) => each.feature === feature)
}

/** The Connections grouped by feature, in feature order, for the Connections page; `only` keeps one feature. */
export function connectionsByFeature(
  connections: Connection[],
  only?: ConnectionFeature,
  features: readonly ConnectionFeatureInfo[] = CONNECTION_FEATURES,
): { feature: ConnectionFeatureInfo; connections: Connection[] }[] {
  return features
    .filter((feature) => !only || feature.id === only)
    .map((feature) => ({ feature, connections: connections.filter((connection) => connection.feature === feature.id) }))
}

/** Whether `feature` can take another Connection: not while each of its kinds that is one per machine already has one. */
export function canAddConnection(feature: ConnectionFeature, connections: Connection[], kinds: readonly ConnectionKindDeclaration[] = CONNECTION_KINDS): boolean {
  return kindsOf(feature, kinds).some((kind) => !kind.single || !connections.some((connection) => connection.kind === kind.kind))
}

/** The colours a `color` field offers. */
export const CONNECTION_COLORS = ACCOUNT_COLORS

/** A Calendar account's status as a Connection's. */
export function calendarConnectionStatus(status: AccountStatus): ConnectionStatus {
  const state = status.state === 'loaded' ? 'ok' : status.state === 'failed' ? 'failing' : status.state === 'loading' ? 'checking' : 'never'
  return { state, summary: statusText(status), ...(status.error ? { error: status.error } : {}) }
}

/** A Calendar account as a Connection, with how its last fetch went. */
export function calendarConnection(account: CalendarAccount, status: AccountStatus): Connection {
  const google = account.kind === 'google'
  const signedOut = google && (!account.signedIn || status.signInNeeded === true)
  // A Google account that was never signed in has nothing to explain beyond its Sign in button.
  const shown = google && !account.signedIn ? { ...status, error: undefined } : status
  return {
    id: account.id,
    kind: account.kind,
    feature: 'calendar',
    name: account.name,
    fields: {
      color: account.color,
      ...(google ? { clientId: account.clientId ?? '' } : { url: account.url }),
      ...(account.kind === 'caldav' ? { username: account.username ?? '' } : {}),
    },
    hasSecret: account.hasSecret,
    detail: google ? (account.email ?? 'Not signed in') : account.url,
    status: calendarConnectionStatus(shown),
    actions: signedOut ? [{ id: 'signIn', label: account.signedIn ? 'Sign in again' : 'Sign in', pending: 'Finish signing in to Google in your browser…' }] : [],
  }
}

/** The Azure Speech connection as a Connection (Work Item 167): its region, and how its last check went. The key is never part of it. */
export function azureSpeechConnection(region: string, status: ConnectionStatus): Connection {
  return {
    id: AZURE_SPEECH_CONNECTION_ID,
    kind: 'azure-speech',
    feature: 'readAloud',
    name: 'Azure Speech',
    fields: { region },
    hasSecret: true,
    detail: `Region ${region}`,
    status,
    actions: [],
  }
}
