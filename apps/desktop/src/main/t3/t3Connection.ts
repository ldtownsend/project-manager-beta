import { homedir } from 'node:os'
import { join } from 'node:path'
import { setTimeout as sleep } from 'node:timers/promises'
import { CHAT_NOT_SET_UP, type T3Status } from '../../shared/t3'
import { findT3, isSupportedVersion, type T3Command } from './findT3'
import { createOwnServer, ServeFailedError } from './ownServer'
import { checkServer, issueSession, openConnection, PROTOCOL, ProtocolChangedError, revokeSession } from './signIn'
import { listT3Apps, type T3App } from './t3Apps'
import type { T3Client } from './t3Client'
import { isLoopback, readLiveServer, type T3Server } from './t3Home'

export interface T3ConnectionOptions {
  /** A folder in the app's data for what the app's own server needs. */
  dataDir: string
  /** The environment `t3` is found in and started from. */
  env: NodeJS.ProcessEnv
  /** The T3 home: the user's own `~/.t3`, a throwaway one in tests. */
  home?: string
  /** The folders to look for an installed T3 app in; the system's by default. */
  appFolders?: string[]
  /** The T3 apps running now; the system's by default. */
  listApps?: () => Promise<T3App[]>
  /** The port of a server the app starts: T3's choice by default, one of their own in tests, which must never take the user's. */
  port?: number
  timings?: Partial<typeof TIMINGS>
}

const TIMINGS = {
  /** Between looks at the T3 home, and between tries to connect. */
  retryMs: 250,
  /** Between looks for a T3 app launching. It gives up on the T3 home after about 10 s. */
  appPollMs: process.platform === 'win32' ? 3000 : 2000,
  /** How long starting a server and connecting may take. */
  startMs: 30_000,
  /** How long a T3 app that just launched has to bring up its server. */
  appWaitMs: 20_000,
  /** How long quitting waits for the attempt under way, and for each session to be revoked. */
  quitMs: 3000,
}
/** A T3 app younger than this may still be waiting for the T3 home. */
const YOUNG_APP_MS = 15_000

/** One attempt's answer that trying again won't change. */
class Settled extends Error {
  constructor(readonly status: T3Status) {
    super(status.status)
  }
}

/**
 * The app's connection to the user's T3 Code (spec §1; ADR 0007, 0015): finds
 * `t3`, connects to the server on the T3 home or starts one, and hands the
 * home back when the T3 app launches. It does nothing until asked to connect,
 * then keeps the connection up by itself.
 */
export function createT3Connection(options: T3ConnectionOptions) {
  const { dataDir, env, appFolders, listApps = listT3Apps } = options
  const home = options.home ?? join(homedir(), '.t3')
  const timings = { ...TIMINGS, ...options.timings }
  const own = createOwnServer({ home, dataDir, pollMs: timings.retryMs, port: options.port })

  let status: T3Status = { status: 'idle' }
  const listeners = new Set<(status: T3Status) => void>()
  let command: T3Command | undefined
  let live: { client: T3Client & { close(): void } } | undefined
  /** Sessions to revoke, each with the `t3` that issued it: the live connection's, and those of connections gone. */
  const sessions = new Map<string, T3Command>()
  /** The session last asked for: in `sessions` once this resolves. */
  let issuing: ReturnType<typeof issue> | undefined
  let currentSession: string | undefined
  /** The attempt under way; a hand-over or closing aborts it. */
  let attempt: { done: Promise<void>; abort: AbortController } | undefined
  let watch: AbortController | undefined
  let closed = false
  let closing: Promise<void> | undefined

  function report(next: T3Status) {
    if (JSON.stringify(next) === JSON.stringify(status)) return
    status = next
    for (const listener of [...listeners]) listener(next)
  }

  /** Starts an attempt in place of any under way. `leaving` is a server that is on its way out. */
  function start({ leaving, delayMs = 0 }: { leaving?: number; delayMs?: number } = {}) {
    attempt?.abort.abort()
    const before = attempt?.done
    const abort = new AbortController()
    report({ status: 'connecting' })
    const done = (async () => {
      await before
      if (delayMs) await sleep(delayMs)
      const result = await connectOnce(abort.signal, leaving).catch((error: unknown): T3Status => ({ status: 'failed', reason: reasonOf(error) }))
      if (abort.signal.aborted) return
      attempt = undefined
      if (result.status !== 'connected') command = undefined
      report(result)
    })()
    attempt = { done, abort }
  }

  async function connectOnce(signal: AbortSignal, leaving: number | undefined): Promise<T3Status> {
    if (!command) {
      const found = await findT3({ home, env, appFolders })
      if (found.status !== 'found') return found
      command = found.command
    }
    const liveServer = async () => {
      const server = await readLiveServer(home)
      return server?.pid === leaving ? null : server
    }

    // A T3 app that just launched is about to bring its own server: starting one now would shut it out.
    if (!(await liveServer()) && (leaving || (await listApps()).some(isYoung))) {
      const until = Date.now() + timings.appWaitMs
      while (!signal.aborted && Date.now() < until && !(await liveServer())) await sleep(timings.retryMs)
    }

    const deadline = Date.now() + timings.startMs
    let reason = 'No server came up'
    while (!signal.aborted && Date.now() < deadline) {
      try {
        const server = (await liveServer()) ?? (await startOwn(command, deadline, signal))
        if (server) return await signIn(command, server, signal)
      } catch (error) {
        if (error instanceof Settled) return error.status
        reason = reasonOf(error)
      }
      await sleep(timings.retryMs)
    }
    return { status: 'failed', reason }
  }

  async function startOwn(t3: T3Command, deadline: number, signal: AbortSignal): Promise<T3Server | null> {
    // Listed first, so an app that launches while the server starts still counts as new.
    const apps = await listApps()
    try {
      const server = await own.start(t3, deadline, signal)
      if (server && !signal.aborted) watchForApps(apps)
      return server
    } catch (error) {
      if (error instanceof ServeFailedError) throw new Settled({ status: 'failed', reason: error.message })
      throw error
    }
  }

  async function issue(t3: T3Command) {
    const session = await issueSession(t3)
    sessions.set(session.sessionId, t3)
    return session
  }

  async function signIn(t3: T3Command, server: T3Server, signal: AbortSignal): Promise<T3Status> {
    // The session's token goes to this address.
    if (!isLoopback(server.origin)) throw new Settled({ status: 'failed', reason: `The server’s address, ${new URL(server.origin).hostname}, isn’t this computer’s own` })
    if (!(await own.adopt(server))) {
      // Someone else has the home now, so there is nothing of the app's to hand back or stop.
      stopWatching()
      own.forget()
    } else if (!watch) {
      const settled = (await listApps()).filter((app) => !isYoung(app))
      if (!signal.aborted) watchForApps(settled)
    }
    const { version, protocol } = await checkServer(server.origin)
    if (!isSupportedVersion(version)) throw new Settled({ status: 'too-old', version })
    if (protocol !== PROTOCOL) throw new Settled({ status: 'protocol-changed', version })
    if (signal.aborted) throw new Error('Stopped')

    const { sessionId, token } = await (issuing = issue(t3))
    if (signal.aborted) throw new Error('Stopped')
    const client = await openConnection(server.origin, token).catch((error: unknown) => {
      throw error instanceof ProtocolChangedError ? new Settled({ status: 'protocol-changed', version }) : error
    })
    if (signal.aborted) {
      client.close()
      throw new Error('Stopped')
    }
    const since = Date.now()
    live = { client }
    currentSession = sessionId
    client.onClose(() => {
      if (live?.client !== client) return
      live = undefined
      currentSession = undefined
      // A connection that keeps falling over isn't hammered.
      if (!closed) start({ delayMs: Date.now() - since < 5000 ? timings.retryMs * 4 : 0 })
    })
    void revokeOld(t3)
    return { status: 'connected', version }
  }

  /** Revokes the sessions of connections gone. Only with a server up: without one, `t3` itself would hold the T3 home a moment. */
  async function revokeOld(t3: T3Command) {
    const old = [...sessions.keys()].filter((sessionId) => sessionId !== currentSession)
    // One that fails runs out by itself within the hour.
    for (const sessionId of old) {
      sessions.delete(sessionId)
      await revokeSession(t3, sessionId).catch(() => {})
    }
  }

  /** While the app's own server has the T3 home: gives it up as soon as a T3 app launches that isn't among `known`. */
  function watchForApps(known: T3App[]) {
    watch?.abort()
    const abort = new AbortController()
    watch = abort
    const pids = new Set(known.map((app) => app.pid))
    void (async () => {
      while (!abort.signal.aborted) {
        const launched = (await listApps().catch(() => [])).some((app) => !pids.has(app.pid))
        if (abort.signal.aborted) return
        if (launched) return handOver()
        await sleep(timings.appPollMs, undefined, { ref: false })
      }
    })()
  }

  function handOver() {
    const leaving = own.pid()
    stopWatching()
    void own.stop()
    const client = live?.client
    live = undefined
    currentSession = undefined
    client?.close()
    if (!closed) start({ leaving })
  }

  function stopWatching() {
    watch?.abort()
    watch = undefined
  }

  /** Connects, or looks again when the last try found nothing usable ("Check again"); resolves with where that ended. */
  async function connect(): Promise<T3Status> {
    if (closed) return status
    if (!live && !attempt) start()
    // An attempt that is replaced (a hand-over) is waited for along with its successor.
    while (attempt && !closed) await attempt.done
    return status
  }

  return {
    status: () => status,
    /** Calls back with every change of status. Returns how to stop listening. */
    onStatus(listener: (status: T3Status) => void): () => void {
      listeners.add(listener)
      return () => listeners.delete(listener)
    },
    connect,
    /** The live connection, connecting first if need be; rejects, with text for the user, when there is none to be had. */
    async connection(): Promise<T3Client> {
      const reached = await connect()
      if (!live) throw new Error(reached.status === 'failed' ? reached.reason : CHAT_NOT_SET_UP)
      return live.client
    },
    /** For the app's quit: signs out, and stops the server the app started. The T3 app's own is left alone. */
    close(): Promise<void> {
      // Set before anything else: dropping the connection below must not start the next one.
      closed = true
      closing ??= (async () => {
        attempt?.abort.abort()
        stopWatching()
        const client = live?.client
        live = undefined
        client?.close()
        await Promise.race([attempt?.done, sleep(timings.quitMs, undefined, { ref: false })])
        const inTime = new Set(sessions.keys())
        // One still being issued is waited for however long that takes (it has a timeout of its own), or it would outlive the app.
        await issuing?.catch(() => {})
        // A `t3` that slow at issuing one gets the time to revoke it too.
        const revoke = (sessionId: string, t3: T3Command) => revokeSession(t3, sessionId, inTime.has(sessionId) ? timings.quitMs : undefined)
        await Promise.all([...sessions].map(([sessionId, t3]) => revoke(sessionId, t3).catch(() => {})))
        sessions.clear()
        await own.stop()
      })()
      return closing
    },
  }
}

export type T3Connection = ReturnType<typeof createT3Connection>

const isYoung = (app: T3App) => app.ageMs < YOUNG_APP_MS

const reasonOf = (error: unknown) => (error instanceof Error ? error.message : String(error))
