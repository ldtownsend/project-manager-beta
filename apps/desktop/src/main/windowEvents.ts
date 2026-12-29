import type { BrowserWindow } from 'electron'
import type { ApiEvents } from '../shared/api'

/** Pushes an event to the window's page, if it is still there. */
export function sendToWindow<E extends keyof ApiEvents>(window: BrowserWindow, event: E, payload: ApiEvents[E]): void {
  if (!window.isDestroyed()) window.webContents.send(`event:${event}`, payload)
}
