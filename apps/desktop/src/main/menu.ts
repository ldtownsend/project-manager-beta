import { BrowserWindow, Menu, type MenuItemConstructorOptions } from 'electron'
import type { OpenResult } from '../shared/api'
import type { Backend } from './backend'

/**
 * The application menu. File ▸ Open Folder and Open Recent work from any
 * window: an empty window takes the Workspace, a Workspace window opens a new one.
 */
export async function installMenu(backend: Backend, newWindow: () => BrowserWindow) {
  const recent = await backend.recentWorkspaces()

  async function openFromMenu(open: (windowId: number) => Promise<OpenResult>) {
    const window = BrowserWindow.getFocusedWindow() ?? newWindow()
    const result = await open(window.id)
    // The renderer reads its Workspace when it loads, so reload it when this window just got one.
    if (result.status === 'opened' && !window.isDestroyed()) window.webContents.reload()
  }

  const template: MenuItemConstructorOptions[] = [
    ...(process.platform === 'darwin' ? [{ role: 'appMenu' as const }] : []),
    {
      label: 'File',
      submenu: [
        {
          label: 'Open Folder…',
          accelerator: 'CmdOrCtrl+O',
          click: () => void openFromMenu((id) => backend.forWindow(id).app.openFolder()),
        },
        {
          label: 'Open Recent',
          enabled: recent.length > 0,
          submenu: recent.map((workspace) => ({
            label: workspace.path,
            click: () => void openFromMenu((id) => backend.forWindow(id).app.openWorkspace(workspace.path)),
          })),
        },
        { type: 'separator' },
        // ⌘W belongs to the app (it closes a tab), so closing the window moves to ⌘⇧W.
        { label: 'Close Window', accelerator: 'CmdOrCtrl+Shift+W', click: () => BrowserWindow.getFocusedWindow()?.close() },
        ...(process.platform === 'darwin' ? [] : [{ role: 'quit' as const }]),
      ],
    },
    { role: 'editMenu' },
    { role: 'viewMenu' },
    // Built by hand: the stock Window menu carries a Close item bound to ⌘W (Ctrl+W on Windows).
    {
      label: 'Window',
      role: 'window',
      submenu: [
        { role: 'minimize' },
        { role: 'zoom' },
        ...(process.platform === 'darwin' ? [{ type: 'separator' as const }, { role: 'front' as const }] : []),
      ],
    },
  ]
  Menu.setApplicationMenu(Menu.buildFromTemplate(template))
}
