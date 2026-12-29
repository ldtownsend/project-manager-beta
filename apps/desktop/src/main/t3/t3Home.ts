import { readFile } from 'node:fs/promises'
import { join } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { z } from 'zod'

/** What a T3 server writes about itself in `userdata/server-runtime.json`, as far as the app reads it. */
const serverRecord = z.object({ pid: z.number().int().positive(), origin: z.url({ protocol: /^https?$/ }), startedAt: z.string() })
export type T3Server = z.infer<typeof serverRecord>

/**
 * The server running on a T3 home, or null. A killed server leaves its record
 * behind and its PID can be used again, so the record counts only while its
 * PID runs and the home's lock is held, as T3's own app checks.
 */
export async function readLiveServer(home: string): Promise<T3Server | null> {
  const server = await readRecord(home)
  return server && isRunning(server.pid) && isLocked(join(home, 'userdata', 'server-owner.sqlite')) ? server : null
}

/** The record as it stands, whether or not its server still runs. */
export async function readRecord(home: string): Promise<T3Server | null> {
  return readFile(join(home, 'userdata', 'server-runtime.json'), 'utf8')
    .then((text) => serverRecord.parse(JSON.parse(text)))
    .catch(() => null)
}

/** Whether an address is this computer's own, which nothing else on the network answers for. */
export function isLoopback(origin: string): boolean {
  return /^(localhost|127(\.\d+){3}|\[::1\])$/.test(new URL(origin).hostname)
}

export function isRunning(pid: number): boolean {
  try {
    process.kill(pid, 0)
    return true
  } catch (error) {
    // Another user's process: running, though not ours to signal.
    return (error as NodeJS.ErrnoException).code === 'EPERM'
  }
}

/** A server holds an exclusive transaction on this file for as long as it lives. Read-only, so asking never makes the file. */
function isLocked(file: string): boolean {
  let db: DatabaseSync | undefined
  try {
    db = new DatabaseSync(file, { readOnly: true, timeout: 0 })
    db.prepare('SELECT 1 FROM sqlite_schema').get()
    return false
  } catch (error) {
    const SQLITE_BUSY = 5
    // The low byte is the primary code; the rest says which kind of busy.
    return (((error as { errcode?: number }).errcode ?? 0) & 0xff) === SQLITE_BUSY
  } finally {
    db?.close()
  }
}
