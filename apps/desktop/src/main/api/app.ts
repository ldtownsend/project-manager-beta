import { DEFAULT_APP_SETTINGS, type AppSettings, type DesktopApi } from '../../shared/api'
import { chatBackendId } from '../../shared/chatBackend'
import { chatDefaults } from '../../shared/chatDefaults'
import { clockSettings } from '../../shared/clock'
import { readAloudSpeed } from '../../shared/readAloud'
import { storedCommandBindings } from '../../shared/commandBindings'
import type { WindowContext } from './context'

export function appApi({ windowId, shared }: WindowContext): DesktopApi['app'] {
  return {
    recentWorkspaces: async () => (await shared.store.load()).recentWorkspaces,
    openFolder: async () => {
      const picked = await shared.options.pickFolder()
      return picked === null ? { status: 'cancelled' } : shared.openFromWindow(windowId, picked)
    },
    openWorkspace: (path) => shared.openFromWindow(windowId, path),
    clearBrowsingData: async () => {
      if (!shared.options.clearBrowsingData) throw new Error('This app can’t clear browsing data.')
      await shared.options.clearBrowsingData()
    },
    settings: async () => withDefaults((await shared.store.load()).settings),
    changeSettings: async (change) => {
      // Shortcuts arrive whole (Work Item 163), shape-checked; the rest of the change is taken as sent.
      // Read aloud's speed is held to its range (Work Item 150).
      const checked: Partial<AppSettings> = {
        ...change,
        ...('commandBindings' in change ? { commandBindings: storedCommandBindings(change.commandBindings) } : {}),
        ...('readAloudSpeed' in change ? { readAloudSpeed: readAloudSpeed(change.readAloudSpeed) } : {}),
        // The clock's settings arrive whole (Work Item 191), shape-checked.
        ...('clock' in change ? { clock: clockSettings(change.clock) } : {}),
        // So are the Chat defaults (Work Item 239).
        ...('chatDefaults' in change ? { chatDefaults: chatDefaults(change.chatDefaults) } : {}),
        ...('chatBackend' in change ? { chatBackend: chatBackendId(change.chatBackend) } : {}),
      }
      const next = await shared.store.update((state) => ({ ...state, settings: { ...state.settings, ...checked } }))
      const settings = withDefaults(next.settings)
      // Every window, the Welcome window included (Work Item 160): the settings are the machine's, not a Workspace's.
      for (const id of shared.openWindows) shared.options.host.send(id, 'settings.changed', settings)
      return settings
    },
    setBrowserShortcuts: async (shortcuts) => {
      shared.options.setBrowserShortcuts?.(shortcuts.filter((shortcut) => typeof shortcut === 'string'))
    },
    showDownload: async (path) => {
      if (typeof path === 'string') shared.options.showDownload?.(path)
    },
  }
}

const withDefaults = (stored: Partial<AppSettings> = {}): AppSettings => ({
  ...DEFAULT_APP_SETTINGS,
  ...stored,
  commandBindings: storedCommandBindings(stored.commandBindings),
  readAloudSpeed: readAloudSpeed(stored.readAloudSpeed ?? 1),
  clock: clockSettings(stored.clock),
  chatDefaults: chatDefaults(stored.chatDefaults),
  chatBackend: chatBackendId(stored.chatBackend),
})
