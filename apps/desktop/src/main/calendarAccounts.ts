import { mkdir, readFile, rename, writeFile } from 'node:fs/promises'
import { randomUUID } from 'node:crypto'
import { join } from 'node:path'
import {
  checkAccountInput,
  neverFetched,
  tidyAccountInput,
  type AccountStatus,
  type CalendarAccount,
  type CalendarAccountInput,
  type CalendarAccountSave,
  type CalendarFeed,
  type ExternalEvent,
  type GoogleSignInResult,
  type SecretsInfo,
} from '../shared/calendarAccounts'
import { fetchAccountEvents, type Range } from './calendarFeeds'
import { createGoogleSync, isSignInNeeded, signInWithGoogle, type GoogleEndpoints } from './googleCalendar'
import type { createStateStore, StoredCalendarAccount } from './stateStore'

/** Where account secrets are kept: Electron's safeStorage in the app, plain base64 in tests. Ciphertext travels as base64. */
export interface SecretStore {
  info(): SecretsInfo
  encrypt(plain: string): Promise<string>
  decrypt(cipher: string): Promise<string>
}

/** A secret store that hides nothing, for tests and as a stand-in before the app is ready. */
export const plainSecrets: SecretStore = {
  info: () => ({ available: true, backend: 'plain_text' }),
  encrypt: async (plain) => Buffer.from(plain, 'utf8').toString('base64'),
  decrypt: async (cipher) => Buffer.from(cipher, 'base64').toString('utf8'),
}

export interface CalendarServiceOptions {
  store: ReturnType<typeof createStateStore>
  /** The folder the event cache file lives in (userData). */
  cacheDir: string
  secrets: SecretStore
  /** Fetches one account's events; the real feeds by default, a stub in tests. */
  fetchEvents?: typeof fetchAccountEvents
  /** How often accounts are refetched while a Calendar is watching; 3 minutes by default. */
  pollMs?: number
  /** Called after accounts change or a fetch ends, so windows can ask again. */
  onChanged: () => void
  now?: () => Date
  /** Google's endpoints (Work Item 51); a fake server in tests. */
  googleEndpoints?: GoogleEndpoints
  /** Opens a URL in the system browser, for Google sign-in. */
  openExternal?: (url: string) => Promise<void>
}

interface CachedAccount {
  range: Range
  events: ExternalEvent[]
  fetchedAt: string
}

const CACHE_FILE = 'calendar-cache.json'
const DEFAULT_POLL_MS = 3 * 60_000
const DAY_MS = 86_400_000

/**
 * Calendar accounts and their events (Work Item 49). Accounts live with the
 * machine state; secrets are encrypted before they get there. Events are
 * fetched in the main process for a window of time around what the Calendar
 * is looking at, kept in memory and in a cache file so the last fetch shows
 * at once on the next launch, and refetched every few minutes while a
 * Calendar Tab is watching. One account failing never hides another.
 */
export function createCalendarService(options: CalendarServiceOptions) {
  const { store, secrets, onChanged } = options
  const fetchEvents = options.fetchEvents ?? fetchAccountEvents
  const pollMs = options.pollMs ?? DEFAULT_POLL_MS
  const now = options.now ?? (() => new Date())
  const cacheFile = join(options.cacheDir, CACHE_FILE)

  let cache: Record<string, CachedAccount> | undefined
  const errors = new Map<string, string>()
  /** When each failing account last failed, so a broken feed is retried on the poll's rhythm, not on every look. */
  const failedAt = new Map<string, number>()
  const loading = new Map<string, Promise<void>>()
  /** The windows with a Calendar Tab showing, which keeps polling going. */
  const watchers = new Set<number>()
  let timer: ReturnType<typeof setInterval> | undefined
  /** The span last asked for, which a poll refetches. */
  let wanted: Range | undefined
  const google = createGoogleSync({ endpoints: options.googleEndpoints, now })
  /** Google accounts whose sign-in is missing, expired or revoked: nothing is fetched for them until the user signs in again. */
  const signInNeeded = new Set<string>()
  /** The Google sign-in waiting on the browser, if any; a newer one replaces it. */
  let signingIn: AbortController | undefined

  async function loadCache(): Promise<Record<string, CachedAccount>> {
    if (cache) return cache
    try {
      cache = JSON.parse(await readFile(cacheFile, 'utf8')) as Record<string, CachedAccount>
    } catch {
      cache = {}
    }
    return cache
  }

  let writing = Promise.resolve()
  function saveCache(next: Record<string, CachedAccount>) {
    cache = next
    writing = writing
      .then(async () => {
        await mkdir(options.cacheDir, { recursive: true })
        await writeFile(`${cacheFile}.tmp`, JSON.stringify(next))
        await rename(`${cacheFile}.tmp`, cacheFile)
      })
      .catch(() => {})
    return writing
  }

  async function stored(): Promise<StoredCalendarAccount[]> {
    return (await store.load()).calendarAccounts
  }

  const publicShape = ({ secret, token, ...account }: StoredCalendarAccount): CalendarAccount => ({
    ...account,
    hasSecret: secret !== undefined,
    ...(account.kind === 'google' ? { signedIn: token !== undefined } : {}),
  })

  async function accounts(): Promise<CalendarAccount[]> {
    return (await stored()).map(publicShape)
  }

  async function saveAccount(input: CalendarAccountInput): Promise<CalendarAccountSave> {
    const existing = input.id ? (await stored()).find((a) => a.id === input.id) : undefined
    if (input.id && !existing) return { status: 'rejected', problems: ['That account is gone.'] }
    const adding = !existing
    const problems = checkAccountInput(input, { adding: adding || existing!.secret === undefined })
    if (problems.length) return { status: 'rejected', problems }
    const info = secrets.info()
    if (typeof input.secret === 'string' && !info.available) {
      return { status: 'rejected', problems: ['Secrets can’t be stored on this machine: the OS keychain isn’t available.'] }
    }
    if (input.kind === 'google' && !info.available) {
      return { status: 'rejected', problems: ['A Google account needs the OS keychain to keep its sign-in, and it isn’t available.'] }
    }
    const tidy = tidyAccountInput(input)
    const keepsSecret = tidy.kind === 'caldav' || tidy.kind === 'google'
    const secret =
      !keepsSecret || tidy.secret === null ? undefined : typeof tidy.secret === 'string' ? await secrets.encrypt(tidy.secret) : existing?.secret
    // A Google sign-in belongs to its OAuth client: a new client ID or secret needs a new sign-in.
    const token =
      tidy.kind === 'google' && existing?.kind === 'google' && existing.clientId === tidy.clientId && secret === existing.secret ? existing.token : undefined
    const account: StoredCalendarAccount = {
      id: existing?.id ?? randomUUID(),
      name: tidy.name,
      color: tidy.color,
      kind: tidy.kind,
      url: tidy.url,
      ...(tidy.username ? { username: tidy.username } : {}),
      ...(tidy.clientId ? { clientId: tidy.clientId } : {}),
      ...(token !== undefined && existing?.email ? { email: existing.email } : {}),
      ...(secret !== undefined ? { secret } : {}),
      ...(token !== undefined ? { token } : {}),
    }
    await store.update((state) => ({
      ...state,
      calendarAccounts: existing ? state.calendarAccounts.map((a) => (a.id === account.id ? account : a)) : [...state.calendarAccounts, account],
    }))
    // What was fetched for the old URL or password no longer stands.
    const current = await loadCache()
    if (current[account.id]) {
      const { [account.id]: _dropped, ...rest } = current
      await saveCache(rest)
    }
    errors.delete(account.id)
    failedAt.delete(account.id)
    if (token === undefined) google.forget(account.id)
    signInNeeded.delete(account.id)
    onChanged()
    void fetchOne(account, wanted ?? defaultRange())
    return { status: 'saved', account: publicShape(account) }
  }

  async function removeAccount(id: string): Promise<void> {
    await store.update((state) => ({ ...state, calendarAccounts: state.calendarAccounts.filter((a) => a.id !== id) }))
    const current = await loadCache()
    const { [id]: _dropped, ...rest } = current
    await saveCache(rest)
    errors.delete(id)
    failedAt.delete(id)
    signInNeeded.delete(id)
    google.forget(id)
    onChanged()
  }

  /**
   * Signs a Google account in, or in again, in the system browser, with the
   * OAuth client already stored: nothing in Settings is entered again. On
   * success the refresh token is stored encrypted and the events are fetched.
   */
  async function signIn(id: string): Promise<GoogleSignInResult> {
    const account = (await stored()).find((a) => a.id === id)
    if (!account || account.kind !== 'google' || !account.clientId) return { status: 'failed', error: 'That isn’t a Google account.' }
    if (!options.openExternal) return { status: 'failed', error: 'This app can’t open a browser.' }
    signingIn?.abort()
    const controller = new AbortController()
    signingIn = controller
    try {
      const client = { clientId: account.clientId, ...(account.secret ? { clientSecret: await secrets.decrypt(account.secret) } : {}) }
      const tokens = await signInWithGoogle({ client, openExternal: options.openExternal, endpoints: options.googleEndpoints, signal: controller.signal, now })
      google.forget(id)
      const email = await google.primaryEmail(publicShape(account), client, tokens).catch(() => undefined)
      const token = await secrets.encrypt(tokens.refreshToken)
      const updated = await store.update((state) => ({
        ...state,
        calendarAccounts: state.calendarAccounts.map((a) => (a.id === id ? { ...a, token, ...(email ? { email } : {}) } : a)),
      }))
      signInNeeded.delete(id)
      errors.delete(id)
      failedAt.delete(id)
      onChanged()
      const signedIn = updated.calendarAccounts.find((a) => a.id === id)
      if (signedIn) void fetchOne(signedIn, wanted ?? defaultRange())
      return { status: 'signed-in', ...(email ? { email } : {}) }
    } catch (error) {
      return { status: 'failed', error: error instanceof Error ? error.message : String(error) }
    } finally {
      if (signingIn === controller) signingIn = undefined
    }
  }

  /** A fetch window around `range`: a month before and two after, so stepping the Calendar rarely needs another fetch. */
  function windowAround(range: Range): Range {
    const start = new Date(range.start)
    const end = new Date(range.end)
    return {
      start: new Date(Date.UTC(start.getUTCFullYear(), start.getUTCMonth() - 1, 1)).toISOString(),
      end: new Date(Date.UTC(end.getUTCFullYear(), end.getUTCMonth() + 3, 1)).toISOString(),
    }
  }

  function defaultRange(): Range {
    const today = now()
    return windowAround({ start: today.toISOString(), end: new Date(today.getTime() + DAY_MS).toISOString() })
  }

  function covers(cached: CachedAccount | undefined, range: Range): cached is CachedAccount {
    return !!cached && cached.range.start <= range.start && cached.range.end >= range.end
  }

  function stale(cached: CachedAccount): boolean {
    return now().getTime() - new Date(cached.fetchedAt).getTime() >= pollMs
  }

  /** Fetches one account's events for `range`, recording the result or the error; one fetch per account at a time. */
  function fetchOne(account: StoredCalendarAccount, range: Range): Promise<void> {
    const running = loading.get(account.id)
    if (running) return running
    const run = (async () => {
      try {
        const secret = account.secret === undefined ? undefined : await secrets.decrypt(account.secret)
        const events =
          account.kind === 'google'
            ? await google.fetchEvents(
                publicShape(account),
                { clientId: account.clientId ?? '', ...(secret !== undefined ? { clientSecret: secret } : {}) },
                account.token === undefined ? undefined : await secrets.decrypt(account.token),
                range,
              )
            : await fetchEvents(publicShape(account), secret, range)
        const current = await loadCache()
        // The memory cache answers at once; the file is written behind it, and settled() waits for it.
        void saveCache({ ...current, [account.id]: { range, events, fetchedAt: now().toISOString() } })
        errors.delete(account.id)
        signInNeeded.delete(account.id)
      } catch (error) {
        errors.set(account.id, error instanceof Error ? error.message : String(error))
        failedAt.set(account.id, now().getTime())
        if (isSignInNeeded(error)) signInNeeded.add(account.id)
      } finally {
        loading.delete(account.id)
      }
      onChanged()
    })()
    loading.set(account.id, run)
    return run
  }

  /** Fetches one account again now, for the span last asked for (or around today); resolves when it has ended. */
  async function refreshAccount(id: string): Promise<void> {
    const account = (await stored()).find((a) => a.id === id)
    if (!account) return
    // Asked for by hand, a signed-out Google account is tried too, so the row says what is wrong.
    await fetchOne(account, wanted ?? defaultRange())
  }

  /** Fetches every account for the span last asked for (or around today), together; resolves when all have ended. */
  async function refresh(range: Range = wanted ?? defaultRange()): Promise<void> {
    wanted = range
    const all = await stored()
    // A signed-out Google account waits for its sign-in, not the poll.
    await Promise.all(all.filter((account) => !signInNeeded.has(account.id)).map((account) => fetchOne(account, range)))
  }

  /**
   * The events in `range` and each account's status. What the cache holds for
   * the range is answered at once, with a refetch started if it has gone
   * stale; an account with nothing cached for the range is fetched first.
   */
  async function events(range: Range): Promise<CalendarFeed> {
    const all = await stored()
    const current = await loadCache()
    const fetchRange = windowAround(range)
    wanted = fetchRange
    const waits: Promise<void>[] = []
    for (const account of all) {
      const cached = current[account.id]
      const recentlyFailed = signInNeeded.has(account.id) || now().getTime() - (failedAt.get(account.id) ?? -Infinity) < pollMs
      if (!covers(cached, range)) {
        if (!recentlyFailed) waits.push(fetchOne(account, fetchRange))
      } else if (stale(cached) && !recentlyFailed) void fetchOne(account, fetchRange)
    }
    await Promise.all(waits)
    const latest = await loadCache()
    const inRange = (event: ExternalEvent) => {
      if (event.allDay) return event.start < range.end.slice(0, 10) && event.end > range.start.slice(0, 10)
      return event.start < range.end && (event.end > range.start || event.start >= range.start)
    }
    return {
      events: all.flatMap((account) => (latest[account.id]?.events ?? []).filter(inRange)),
      statuses: all.map((account) => statusOf(account.id, latest[account.id])),
    }
  }

  function statusOf(id: string, cached: CachedAccount | undefined): AccountStatus {
    const base: AccountStatus = cached ? { id, state: 'loaded', fetchedAt: cached.fetchedAt, events: cached.events.length } : neverFetched(id)
    const error = errors.get(id)
    const signedOut = signInNeeded.has(id) ? { signInNeeded: true } : {}
    if (loading.has(id)) return { ...base, state: 'loading', ...(error ? { error } : {}), ...signedOut }
    if (error) return { ...base, state: 'failed', error, ...signedOut }
    return base
  }

  /** Every account's status, for the Settings list. */
  async function statuses(): Promise<AccountStatus[]> {
    const all = await stored()
    const current = await loadCache()
    return all.map((account) => statusOf(account.id, current[account.id]))
  }

  /** A window's Calendar Tab is showing (`on`) or not; accounts are refetched every `pollMs` while any is. */
  function watch(windowId: number, on: boolean) {
    if (on) watchers.add(windowId)
    else watchers.delete(windowId)
    if (watchers.size && !timer) {
      timer = setInterval(() => void refresh(), pollMs)
      timer.unref?.()
    } else if (!watchers.size && timer) {
      clearInterval(timer)
      timer = undefined
    }
  }

  function close() {
    signingIn?.abort()
    watchers.clear()
    if (timer) clearInterval(timer)
    timer = undefined
  }

  return { accounts, saveAccount, removeAccount, signIn, events, statuses, refresh, refreshAccount, watch, close, secretsInfo: () => secrets.info(), settled: () => writing }
}

export type CalendarService = ReturnType<typeof createCalendarService>
