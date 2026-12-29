import { BrowserWindow, ipcMain } from 'electron'
import { API_CHANNELS } from '../shared/api'
import type { Backend } from './backend'

/**
 * Serves the preload API over IPC. Each call runs against the backend's view
 * for the window that sent it, so a window only ever reaches its own Workspace.
 */
export function serveApi(backend: Backend) {
  for (const channel of API_CHANNELS) {
    const path = channel.split('.')
    const method = path.pop()!
    ipcMain.handle(channel, (event, ...args: unknown[]) => {
      const window = BrowserWindow.fromWebContents(event.sender)
      if (!window) throw new Error('IPC call from a webContents with no window')
      let group: unknown = backend.forWindow(window.id)
      for (const part of path) group = (group as Record<string, unknown>)[part]
      return (group as Record<string, (...args: unknown[]) => unknown>)[method]!(...args)
    })
  }
}
