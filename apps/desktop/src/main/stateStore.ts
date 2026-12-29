import { mkdir, readFile, rename, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import type { AppSettings, RecentWorkspace, WorkspaceLayout } from '../shared/api'
import type { CalendarAccount } from '../shared/calendarAccounts'
import type { ReadAloudEngine } from '../shared/readAloud'

/**
 * A Calendar account as stored: its secret, if any, and for Google its refresh
 * token (`token`), each as safeStorage ciphertext in base64.
 */
export type StoredCalendarAccount = Omit<CalendarAccount, 'hasSecret' | 'signedIn'> & { secret?: string; token?: string }

/**
 * Read aloud as stored (Work Items 152 and 147): the Azure key as safeStorage
 * ciphertext in base64, the local voice chosen, and the engine the user
 * switched to, if they have.
 */
export interface StoredReadAloud {
  azure?: { key: string; region: string; voice: string }
  localVoice?: string
  engine?: ReadAloudEngine
}

export interface WindowBounds {
  x: number
  y: number
  width: number
  height: number
}

/** Per-machine state, kept in Electron's userData folder and never in a Workspace. */
export interface MachineState {
  recentWorkspaces: RecentWorkspace[]
  /** Window size and position, keyed by Workspace path. */
  windowBounds: Record<string, WindowBounds>
  /** Tabs and splits, keyed by Workspace path. */
  layouts: Record<string, WorkspaceLayout>
  /** Notes opened most recently, newest first, keyed by Workspace path. */
  recentNotes: Record<string, string[]>
  /** Canvases opened most recently, newest first, keyed by Workspace path. */
  recentCanvases: Record<string, string[]>
  /** The Repo picked last on a Board (#202), `''` the home repo, keyed by Workspace path; left out for All Repos. A new Board tab starts on it. */
  boardRepos?: Record<string, string>
  /** Calendar accounts (Work Item 49): per machine, not per Workspace. */
  calendarAccounts: StoredCalendarAccount[]
  /** The `claude` version whose outdated warning the user closed (Work Item 110). Another version brings the warning back. */
  dismissedCliWarning?: string
  /** Read aloud's engine settings (Work Item 152): per machine, not per Workspace. */
  readAloud?: StoredReadAloud
  /** The Settings view's own settings, those the user has changed; the rest are `DEFAULT_APP_SETTINGS`. */
  settings?: Partial<AppSettings>
}

const STATE_FILE = 'state.json'
const emptyState = (): MachineState => ({ recentWorkspaces: [], windowBounds: {}, layouts: {}, recentNotes: {}, recentCanvases: {}, calendarAccounts: [] })

export function createStateStore(userDataDir: string) {
  const file = join(userDataDir, STATE_FILE)
  let cache: MachineState | undefined
  let writing = Promise.resolve()

  async function load(): Promise<MachineState> {
    if (cache) return cache
    try {
      cache = { ...emptyState(), ...(JSON.parse(await readFile(file, 'utf8')) as Partial<MachineState>) }
    } catch {
      cache = emptyState()
    }
    return cache
  }

  const pending = new Set<Promise<unknown>>()

  function update(change: (state: MachineState) => MachineState): Promise<MachineState> {
    const done = write(change)
    pending.add(done)
    void done.finally(() => pending.delete(done)).catch(() => {})
    return done
  }

  /** Resolves once every update made so far is on disk (or has failed). */
  async function settled(): Promise<void> {
    await Promise.allSettled([...pending])
  }

  async function write(change: (state: MachineState) => MachineState): Promise<MachineState> {
    const next = change(await load())
    cache = next
    // Write through a temporary file so a crash never leaves half a file.
    writing = writing.then(async () => {
      await mkdir(userDataDir, { recursive: true })
      const tmp = `${file}.tmp`
      await writeFile(tmp, JSON.stringify(next, null, 2))
      await rename(tmp, file)
    })
    await writing
    return next
  }

  return { load, update, settled }
}

/** The Claude Code version whose notice the user closed on this machine, for the Agent SDK's warning (Work Item 110) and T3's notice (Work Item 274) alike. */
export const cliWarningDismissal = (store: Pick<ReturnType<typeof createStateStore>, 'load' | 'update'>) => ({
  load: async (): Promise<string | undefined> => (await store.load()).dismissedCliWarning,
  save: async (version: string): Promise<void> => void (await store.update((state) => ({ ...state, dismissedCliWarning: version }))),
})
