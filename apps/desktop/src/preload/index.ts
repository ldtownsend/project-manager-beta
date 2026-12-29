import { contextBridge, ipcRenderer } from 'electron'
import { API_CHANNELS, API_EVENTS, type ApiEvent, type DesktopBridge } from '../shared/api'

// Builds `window.desktop` from the channel list: `workspace.tree()` invokes the `workspace.tree` channel.
interface Group { [key: string]: Group | ((...args: unknown[]) => Promise<unknown>) }
const api: Group = {}
for (const channel of API_CHANNELS) {
  const path = channel.split('.')
  const method = path.pop()!
  let group = api
  for (const part of path) group = (group[part] ??= {}) as Group
  group[method] = (...args) => ipcRenderer.invoke(channel, ...args)
}

// Events the main process pushes arrive on `event:<name>`, e.g. `event:terminal.data`.
function on(event: ApiEvent, listener: (payload: unknown) => void): () => void {
  if (!API_EVENTS.includes(event)) throw new Error(`Unknown event ${event}`)
  const channel = `event:${event}`
  const handler = (_event: Electron.IpcRendererEvent, payload: unknown) => listener(payload)
  ipcRenderer.on(channel, handler)
  return () => ipcRenderer.removeListener(channel, handler)
}

contextBridge.exposeInMainWorld('desktop', { ...api, on } as unknown as DesktopBridge)
