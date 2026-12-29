import type { ChildProcess } from 'node:child_process'
import { mkdir, readFile, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { setTimeout as sleep } from 'node:timers/promises'
import { z } from 'zod'
import { isStartedBy, processStartedAt } from './processes'
import { startT3, type T3Command } from './findT3'
import { isRunning, readLiveServer, readRecord, type T3Server } from './t3Home'

/** `t3 serve` exits with this when another server already has the T3 home. */
const HOME_TAKEN = 78
/** How long stopping a server that is still starting (Windows) waits to learn its PID. */
const STARTS_WITHIN_MS = 5000
/** Start times are read to the second; two this close are the same process. */
const SAME_START_MS = 5000

/** The server the app left word of, to know its own again after a crash. */
const noteSchema = z.object({ appPid: z.number(), appStartedAt: z.number().optional(), pid: z.number(), startedAt: z.string().optional() })

/** `t3 serve` won't run here, for a reason trying again won't change. */
export class ServeFailedError extends Error {}

export interface OwnServerOptions {
  home: string
  /** A folder in the app's data for the server's working folder and the note about it. */
  dataDir: string
  pollMs: number
  /** The port it serves on; T3's choice by default. */
  port?: number
}

/**
 * The `t3 serve` the app started, if any: it outlives the app unless stopped,
 * and the app never stops a server it didn't start.
 */
export function createOwnServer({ home, dataDir, pollMs, port }: OwnServerOptions) {
  const noteFile = join(dataDir, 'server.json')
  let child: ChildProcess | undefined
  /** The server's PID: the child's own, except where a launcher (Windows' cmd.exe) stays in between. */
  let pid: number | undefined

  /** When the server on record before ours started did: a dead one's, which looks live once ours holds the lock if its PID is in use again. */
  let staleStartedAt: string | undefined
  const readNewServer = async () => {
    const server = await readLiveServer(home)
    return server?.startedAt === staleStartedAt ? null : server
  }

  let appStartedAt: Promise<number | undefined> | undefined
  const note = async (startedAt?: string) => {
    const noted = { appPid: process.pid, pid, startedAt }
    await writeFile(noteFile, JSON.stringify({ ...noted, appStartedAt: await (appStartedAt ??= processStartedAt(process.pid)) }))
  }

  return {
    pid: () => pid,

    /** Takes back a server an earlier run of the app left behind. One that another running copy of the app started stays that copy's. */
    async adopt(server: T3Server): Promise<boolean> {
      if (pid === server.pid) return true
      const left = await readFile(noteFile, 'utf8').then((text) => noteSchema.parse(JSON.parse(text))).catch(() => null)
      if (left?.pid !== server.pid || (left.startedAt && left.startedAt !== server.startedAt)) return false
      if (await isOtherCopy(left)) return false
      pid = server.pid
      await note(server.startedAt)
      return true
    },

    /**
     * Starts `t3 serve` and resolves once its record is live; null when another
     * server got the T3 home first, or `signal` aborted (the child is then the caller's to `stop`).
     */
    async start(command: T3Command, deadline: number, signal: AbortSignal): Promise<T3Server | null> {
      const folder = join(dataDir, 'folder')
      await mkdir(folder, { recursive: true })
      staleStartedAt = (await readRecord(home))?.startedAt
      if (signal.aborted) return null
      const started = startT3(command, ['serve', '--host', '127.0.0.1', ...(port === undefined ? [] : ['--port', String(port)]), '--no-browser', folder], folder)
      started.unref()
      let ended: string | number | undefined
      started.once('error', (error) => (ended ??= error.message))
      started.once('exit', (code, signalName) => (ended ??= code ?? signalName ?? 'unknown'))
      child = started
      pid = started.pid
      if (pid) await note()

      while (!signal.aborted) {
        if (ended !== undefined) {
          this.forget()
          if (ended === HOME_TAKEN) return null
          throw new ServeFailedError(`The server stopped with exit code ${ended}`)
        }
        const server = await readNewServer()
        const ours = server && started.pid && !signal.aborted ? await isOurs(server, started.pid) : null
        if (server && ours && !signal.aborted) {
          pid = server.pid
          await note(server.startedAt)
          return server
        }
        if (ours === false && !signal.aborted) {
          // Another server got the home while ours was starting. Ours would only exit with 78: end it here.
          started.kill()
          this.forget()
          return null
        }
        if (Date.now() > deadline) {
          await this.stop()
          throw new Error('The server took too long to start')
        }
        await sleep(pollMs)
      }
      return null
    },

    /** The app's server is gone, and its PID may be anyone's by now. */
    forget() {
      pid = undefined
      child = undefined
    },

    /** Asks the app's server to stop (SIGTERM; on Windows it ends at once), without waiting for it. */
    async stop(): Promise<void> {
      if (!pid) return
      if (process.platform === 'win32' && child && pid === child.pid) {
        // Still starting: its PID isn't known yet, and ending cmd.exe alone would leave it running.
        const until = Date.now() + STARTS_WITHIN_MS
        while (child.exitCode === null && Date.now() < until) {
          const server = await readNewServer()
          const ours = server ? await isOurs(server, pid) : null
          if (server && ours) pid = server.pid
          if (ours !== null) break
          await sleep(100)
        }
      }
      for (const each of new Set([pid, child?.pid])) {
        try {
          if (each) process.kill(each, 'SIGTERM')
        } catch {
          // Gone already.
        }
      }
      this.forget()
    },
  }
}

/** Whether a server is the child, or was started by it through a launcher; null when the system won't say. */
const isOurs = async (server: T3Server, childPid: number) => server.pid === childPid || isStartedBy(server.pid, childPid)

/** Whether the app that left the note still runs, rather than another process with its PID. */
async function isOtherCopy({ appPid, appStartedAt }: z.infer<typeof noteSchema>): Promise<boolean> {
  if (appPid === process.pid || !isRunning(appPid)) return false
  const startedAt = await processStartedAt(appPid)
  // Not known for certain: leave the server to the copy that may be using it.
  if (startedAt === undefined || appStartedAt === undefined) return true
  return Math.abs(startedAt - appStartedAt) < SAME_START_MS
}
