import { resolve } from 'node:path'
import { PRE_ALLOWED_APP_TOOLS } from '../shared/appPlugin'

/**
 * The app plugin's folder (apps/desktop/plugin), in the app's own folder: from
 * out/main when built and src/main in tests alike. Claude Code is pointed at it
 * for each launch, so nothing is installed into the Workspace or `~/.claude`.
 */
export const APP_PLUGIN_DIR = resolve(__dirname, '../../plugin')

/** How the Chat starts `claude` with the app plugin loaded (#46). */
export interface AppPluginLaunch {
  dir: string
  /** Rules for the app's tools, pre-allowed so Claude never asks to use them. */
  allowedTools: readonly string[]
  /**
   * Added to `claude`'s environment, which its hooks and plugin servers inherit:
   * the Node to run the plugin's scripts with (Electron, as Node, so no separate
   * Node is needed), the app's `userData`, where the plugin finds the running app,
   * and a mark that the app started it, so the plugin leaves the window tools to the app.
   */
  env: Record<string, string>
}

export function appPluginLaunch(userDataDir: string): AppPluginLaunch {
  return {
    dir: APP_PLUGIN_DIR,
    allowedTools: PRE_ALLOWED_APP_TOOLS,
    env: { PROJECT_MANAGER_NODE: process.execPath, PROJECT_MANAGER_USER_DATA: userDataDir, PROJECT_MANAGER_IN_APP: '1' },
  }
}
