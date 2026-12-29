// A Google Calendar account (Work Item 51): sign-in in the system browser with
// the OAuth loopback flow and PKCE, as Google recommends for desktop apps, and
// read-only events through Calendar API v3, synced incrementally with sync
// tokens. The OAuth client is the user's own (a "Desktop app" client in their
// Google Cloud project); the app only ever asks for calendar.readonly.

import { createHash, randomBytes } from 'node:crypto'
import { createServer, type Server } from 'node:http'
import type { AddressInfo } from 'node:net'
import type { CalendarAccount, ExternalEvent } from '../shared/calendarAccounts'
import type { Range } from './calendarFeeds'

/** Where Google's endpoints are: the real ones, or a fake server in tests. */
export interface GoogleEndpoints {
  /** The authorization endpoint the browser opens. */
  auth: string
  /** The token endpoint, for the code exchange and refreshes. */
  token: string
  /** Calendar API v3's base, without a trailing slash. */
  api: string
}

export const GOOGLE_ENDPOINTS: GoogleEndpoints = {
  auth: 'https://accounts.google.com/o/oauth2/v2/auth',
  token: 'https://oauth2.googleapis.com/token',
  api: 'https://www.googleapis.com/calendar/v3',
}

export const GOOGLE_SCOPE = 'https://www.googleapis.com/auth/calendar.readonly'

/** How long a sign-in waits for the browser before giving up. */
const SIGN_IN_TIMEOUT_MS = 5 * 60_000
/** A runaway guard on paging through one calendar's events. */
const MAX_PAGES = 40

/**
 * The sign-in is missing, expired or revoked (Google's `invalid_grant`): only
 * signing in again helps. In a Google Cloud project still in Testing, this
 * happens every seven days.
 */
export class SignInNeeded extends Error {
  override name = 'SignInNeeded'
}

export function isSignInNeeded(error: unknown): boolean {
  return error instanceof Error && error.name === 'SignInNeeded'
}

export interface GoogleClient {
  clientId: string
  clientSecret?: string
}

export interface GoogleTokens {
  refreshToken: string
  accessToken: string
  /** When the access token stops working, in ms since the epoch. */
  expiresAt: number
}

const base64url = (bytes: Buffer) => bytes.toString('base64url')

/**
 * Signs in to Google in the system browser: a one-off HTTP listener on a
 * random loopback port receives the authorization code, which is exchanged,
 * with the PKCE verifier, for a refresh token. Resolves with the tokens, or
 * rejects when the user declines, the browser never comes back, or `signal`
 * aborts (a newer sign-in replaced this one).
 */
export async function signInWithGoogle(options: {
  client: GoogleClient
  openExternal: (url: string) => Promise<void>
  endpoints?: GoogleEndpoints
  signal?: AbortSignal
  timeoutMs?: number
  now?: () => Date
}): Promise<GoogleTokens> {
  const endpoints = options.endpoints ?? GOOGLE_ENDPOINTS
  const now = options.now ?? (() => new Date())
  const verifier = base64url(randomBytes(32))
  const challenge = base64url(createHash('sha256').update(verifier).digest())
  const state = base64url(randomBytes(16))

  let server: Server | undefined
  let timer: NodeJS.Timeout | undefined
  const onAbort = () => server?.emit('pm-abort')
  try {
    const { code, redirectUri } = await new Promise<{ code: string; redirectUri: string }>((resolve, reject) => {
      const page = (title: string, text: string) =>
        `<!doctype html><meta charset="utf-8"><title>${title}</title><body style="font:15px system-ui;margin:3em"><h1 style="font-size:20px">${title}</h1><p>${text}</p></body>`
      let redirectUri = ''
      server = createServer((request, response) => {
        const url = new URL(request.url ?? '/', redirectUri)
        const returned = url.searchParams.get('state')
        const code = url.searchParams.get('code')
        const error = url.searchParams.get('error')
        if (!code && !error) {
          response.writeHead(404).end()
          return
        }
        response.writeHead(200, { 'content-type': 'text/html; charset=utf-8' })
        if (returned !== state) {
          response.end(page('Sign-in failed', 'This answer was not for the sign-in Project Manager started. Try again from Settings.'))
          reject(new Error('Google’s answer did not match this sign-in.'))
        } else if (error) {
          response.end(page('Sign-in cancelled', 'Project Manager was not given access. You can close this tab.'))
          reject(new Error(error === 'access_denied' ? 'Google sign-in was cancelled.' : `Google sign-in failed: ${error}`))
        } else {
          response.end(page('Signed in', 'Project Manager can now read your calendars. You can close this tab and go back to the app.'))
          resolve({ code: code!, redirectUri })
        }
      })
      server.on('pm-abort', () => reject(new Error('Another Google sign-in replaced this one.')))
      server.on('error', reject)
      server.listen(0, '127.0.0.1', () => {
        redirectUri = `http://127.0.0.1:${(server!.address() as AddressInfo).port}`
        const auth = new URL(endpoints.auth)
        auth.search = new URLSearchParams({
          client_id: options.client.clientId,
          redirect_uri: redirectUri,
          response_type: 'code',
          scope: GOOGLE_SCOPE,
          code_challenge: challenge,
          code_challenge_method: 'S256',
          state,
          // A fresh refresh token on every sign-in, including a sign-in again after one expired.
          access_type: 'offline',
          prompt: 'consent',
        }).toString()
        options.openExternal(auth.toString()).catch(reject)
      })
      timer = setTimeout(() => reject(new Error('Google sign-in timed out: nothing came back from the browser.')), options.timeoutMs ?? SIGN_IN_TIMEOUT_MS)
      if (options.signal?.aborted) onAbort()
      options.signal?.addEventListener('abort', onAbort)
    })

    const tokens = await tokenRequest(endpoints, options.client, {
      grant_type: 'authorization_code',
      code,
      code_verifier: verifier,
      redirect_uri: redirectUri,
    })
    if (!tokens.refresh_token) throw new Error('Google did not return a refresh token. Remove Project Manager’s access in your Google account and sign in again.')
    return { refreshToken: tokens.refresh_token, accessToken: tokens.access_token, expiresAt: now().getTime() + tokens.expires_in * 1000 }
  } finally {
    clearTimeout(timer)
    options.signal?.removeEventListener('abort', onAbort)
    server?.close()
  }
}

interface TokenResponse {
  access_token: string
  expires_in: number
  refresh_token?: string
}

/** A call to the token endpoint. `invalid_grant` means the sign-in no longer stands. */
async function tokenRequest(endpoints: GoogleEndpoints, client: GoogleClient, params: Record<string, string>): Promise<TokenResponse> {
  const body = new URLSearchParams({ client_id: client.clientId, ...(client.clientSecret ? { client_secret: client.clientSecret } : {}), ...params })
  const response = await fetch(endpoints.token, { method: 'POST', headers: { 'content-type': 'application/x-www-form-urlencoded' }, body })
  const json = (await response.json().catch(() => ({}))) as Partial<TokenResponse> & { error?: string; error_description?: string }
  if (response.ok && json.access_token) return json as TokenResponse
  const reason = (json.error_description ?? json.error ?? `${response.status} ${response.statusText}`).replace(/\.$/, '')
  if (json.error === 'invalid_grant') throw new SignInNeeded(`Google needs you to sign in again (${reason}).`)
  throw new Error(`Google refused the sign-in: ${reason}`)
}

/** What Calendar API v3 returns for an event, as far as the app reads it. */
interface GoogleEvent {
  id: string
  status?: 'confirmed' | 'tentative' | 'cancelled'
  summary?: string
  location?: string
  description?: string
  start?: { date?: string; dateTime?: string }
  end?: { date?: string; dateTime?: string }
}

/** A Google event as the Calendar's event, or null for one the app can't place (no start). */
export function googleEventToExternal(event: GoogleEvent, calendarId: string, accountId: string): ExternalEvent | null {
  const start = event.start
  if (!start?.date && !start?.dateTime) return null
  const allDay = start.date !== undefined
  const at = (when: { date?: string; dateTime?: string } | undefined) =>
    allDay ? when?.date : when?.dateTime ? new Date(when.dateTime).toISOString() : undefined
  const startAt = at(start)!
  const description = event.description ? plainText(event.description) : undefined
  return {
    id: `${calendarId}/${event.id}`,
    accountId,
    title: event.summary?.trim() || '(No title)',
    allDay,
    start: startAt,
    end: at(event.end) ?? startAt,
    ...(event.location ? { location: event.location } : {}),
    ...(description ? { description } : {}),
  }
}

/** Google descriptions may be HTML; the drawer shows plain text. */
function plainText(html: string): string {
  return html
    .replace(/<br\s*\/?>/gi, '\n')
    .replace(/<\/(p|div|li)>/gi, '\n')
    .replace(/<[^>]+>/g, '')
    .replace(/&nbsp;/g, ' ')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/&amp;/g, '&')
    .replace(/\n{3,}/g, '\n\n')
    .trim()
}

/** One calendar's synced events: everything from `floor` on, and the token that asks Google only for what changed since. */
interface CalendarSync {
  floor: string
  syncToken?: string
  events: Map<string, ExternalEvent>
}

/**
 * Google accounts' sync state, in memory: the access token while it lasts,
 * and per calendar the events and sync token. The first fetch after launch is
 * a full sync from the window's start; later ones ask only for changes.
 */
export function createGoogleSync(options: { endpoints?: GoogleEndpoints; now?: () => Date } = {}) {
  const endpoints = options.endpoints ?? GOOGLE_ENDPOINTS
  const now = options.now ?? (() => new Date())
  const access = new Map<string, { token: string; expiresAt: number }>()
  const calendars = new Map<string, Map<string, CalendarSync>>()

  async function accessToken(accountId: string, client: GoogleClient, refreshToken: string): Promise<string> {
    const cached = access.get(accountId)
    if (cached && cached.expiresAt - 60_000 > now().getTime()) return cached.token
    const tokens = await tokenRequest(endpoints, client, { grant_type: 'refresh_token', refresh_token: refreshToken })
    access.set(accountId, { token: tokens.access_token, expiresAt: now().getTime() + tokens.expires_in * 1000 })
    return tokens.access_token
  }

  /** A GET on the Calendar API; a 401 drops the access token and tries once more with a fresh one. */
  async function get<T>(accountId: string, client: GoogleClient, refreshToken: string, path: string, params: Record<string, string>): Promise<{ status: number; json: T }> {
    for (let attempt = 0; ; attempt++) {
      const token = await accessToken(accountId, client, refreshToken)
      const url = `${endpoints.api}${path}?${new URLSearchParams(params)}`
      const response = await fetch(url, { headers: { authorization: `Bearer ${token}` } })
      if (response.status === 401 && attempt === 0) {
        access.delete(accountId)
        continue
      }
      const json = (await response.json().catch(() => ({}))) as T & { error?: { message?: string } }
      if (response.status === 410 || response.ok) return { status: response.status, json }
      throw new Error(`Google Calendar answered ${response.status}: ${json.error?.message ?? response.statusText}`)
    }
  }

  /** The calendars the user shows in Google Calendar (and always the primary one). */
  async function shownCalendars(accountId: string, client: GoogleClient, refreshToken: string): Promise<{ id: string; primary: boolean }[]> {
    const shown: { id: string; primary: boolean }[] = []
    let pageToken: string | undefined
    for (let page = 0; page < MAX_PAGES; page++) {
      const { json } = await get<{ items?: { id: string; primary?: boolean; selected?: boolean; hidden?: boolean }[]; nextPageToken?: string }>(
        accountId,
        client,
        refreshToken,
        '/users/me/calendarList',
        { maxResults: '250', ...(pageToken ? { pageToken } : {}) },
      )
      for (const item of json.items ?? []) if (item.primary || (item.selected && !item.hidden)) shown.push({ id: item.id, primary: item.primary === true })
      pageToken = json.nextPageToken
      if (!pageToken) break
    }
    return shown
  }

  /** Brings one calendar up to date: a full sync from `floor` when there is no token (or it expired), else only the changes. */
  async function syncCalendar(account: CalendarAccount, client: GoogleClient, refreshToken: string, calendarId: string, sync: CalendarSync) {
    const path = `/calendars/${encodeURIComponent(calendarId)}/events`
    for (let restart = 0; restart < 2; restart++) {
      const full = sync.syncToken === undefined
      if (full) sync.events.clear()
      let pageToken: string | undefined
      let gone = false
      for (let page = 0; page < MAX_PAGES; page++) {
        const params: Record<string, string> = {
          singleEvents: 'true',
          maxResults: '2500',
          ...(full ? { timeMin: sync.floor } : { syncToken: sync.syncToken!, showDeleted: 'true' }),
          ...(pageToken ? { pageToken } : {}),
        }
        const { status, json } = await get<{ items?: GoogleEvent[]; nextPageToken?: string; nextSyncToken?: string }>(account.id, client, refreshToken, path, params)
        // The sync token is too old: Google says to wipe and sync in full again.
        if (status === 410) {
          gone = true
          break
        }
        for (const item of json.items ?? []) {
          const key = `${calendarId}/${item.id}`
          const event = item.status === 'cancelled' ? null : googleEventToExternal(item, calendarId, account.id)
          if (event) sync.events.set(key, event)
          else sync.events.delete(key)
        }
        pageToken = json.nextPageToken
        if (!pageToken) {
          sync.syncToken = json.nextSyncToken
          break
        }
      }
      if (!gone) return
      sync.syncToken = undefined
    }
  }

  return {
    /**
     * The account's events from every shown calendar, synced up to date. A
     * range starting before what was synced makes a full sync from there.
     */
    async fetchEvents(account: CalendarAccount, client: GoogleClient, refreshToken: string | undefined, range: Range): Promise<ExternalEvent[]> {
      if (!refreshToken) throw new SignInNeeded('Not signed in to Google yet.')
      const shown = await shownCalendars(account.id, client, refreshToken)
      const mine = calendars.get(account.id) ?? new Map<string, CalendarSync>()
      calendars.set(account.id, mine)
      for (const id of mine.keys()) if (!shown.some((c) => c.id === id)) mine.delete(id)
      for (const { id } of shown) {
        let sync = mine.get(id)
        if (!sync || range.start < sync.floor) {
          sync = { floor: range.start, events: new Map() }
          mine.set(id, sync)
        }
        await syncCalendar(account, client, refreshToken, id, sync)
      }
      return [...mine.values()].flatMap((sync) => [...sync.events.values()])
    },
    /** The address of the account a fresh access token belongs to: its primary calendar's ID. */
    async primaryEmail(account: CalendarAccount, client: GoogleClient, tokens: GoogleTokens): Promise<string | undefined> {
      access.set(account.id, { token: tokens.accessToken, expiresAt: tokens.expiresAt })
      const shown = await shownCalendars(account.id, client, tokens.refreshToken)
      return shown.find((c) => c.primary)?.id
    },
    /** Forgets an account's tokens and synced events: after a new sign-in, a changed client, or removal. */
    forget(accountId: string) {
      access.delete(accountId)
      calendars.delete(accountId)
    },
  }
}

export type GoogleSync = ReturnType<typeof createGoogleSync>
