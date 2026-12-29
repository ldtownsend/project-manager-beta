import { mkdir, readFile, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { z } from 'zod'
import { realPath } from '../fileSystem'

const bindingSchema = z.object({ workspace: z.string() })

/**
 * The Workspace each of the Chats' T3 threads belongs to, kept per machine in the app's data, one file per
 * thread. Two Workspaces that check the same Repo share its T3 project (ADR 0010), so a thread's project
 * doesn't say whose it is; this does. A thread is bound to the first Workspace a Chat uses it in, the one
 * the app made it for, and the first binding stands, even with two app instances binding at once: only a
 * Chat of that Workspace takes the thread up, so its tools always act there (ADR 0012).
 */
export function createThreadWorkspaces(folder: string) {
  const fileOf = (threadId: string) => join(folder, `${encodeURIComponent(threadId)}.json`)

  async function boundTo(threadId: string): Promise<string | undefined> {
    try {
      return bindingSchema.parse(JSON.parse(await readFile(fileOf(threadId), 'utf8'))).workspace
    } catch {
      return undefined
    }
  }

  return {
    /**
     * Whether a Chat of the Workspace at `root` may use the thread: it is bound to that Workspace, or to none
     * yet, and is bound to it now.
     */
    async claim(threadId: string, root: string): Promise<boolean> {
      const own = await realPath(root)
      await mkdir(folder, { recursive: true, mode: 0o700 })
      try {
        await writeFile(fileOf(threadId), JSON.stringify({ workspace: own }), { flag: 'wx', mode: 0o600 })
        return true
      } catch (error) {
        if ((error as NodeJS.ErrnoException).code !== 'EEXIST') throw error
      }
      const bound = await boundTo(threadId)
      return bound === undefined || bound === own
    },
    /** Whether the thread belongs to a Workspace other than the one at `root`. One bound to none is no other's. */
    async elsewhere(threadId: string, root: string): Promise<boolean> {
      const bound = await boundTo(threadId)
      return bound !== undefined && bound !== (await realPath(root))
    },
  }
}

export type ThreadWorkspaces = ReturnType<typeof createThreadWorkspaces>
