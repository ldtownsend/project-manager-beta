// Names of the app plugin (#46) that the app and the plugin both use. They must
// match plugin/.claude-plugin/plugin.json and plugin/.mcp.json.

import type { DrawElement } from './drawCanvas'

/** The plugin's `name` in plugin.json. */
export const APP_PLUGIN_NAME = 'project-manager'

/** The plugin's MCP server in .mcp.json, which serves the app's tools. */
export const APP_TOOLS_SERVER = 'app'

/** The app's tools, by the names Claude calls them. */
export const APP_TOOLS = {
  createWorkItem: 'create_work_item',
  listWorkItems: 'list_work_items',
  getWorkItem: 'get_work_item',
  updateWorkItem: 'update_work_item',
  linkCalendarEvent: 'link_calendar_event',
  openInApp: 'open_in_app',
  drawCanvas: 'draw_canvas',
} as const

export type AppTool = (typeof APP_TOOLS)[keyof typeof APP_TOOLS]

/** The name Claude Code gives a plugin server's tool, which permission rules use. */
export function appToolRule(tool: AppTool): string {
  return `mcp__plugin_${APP_PLUGIN_NAME}_${APP_TOOLS_SERVER}__${tool}`
}

/**
 * The MCP server that serves the app's window tools, `open_in_app` (#47) and
 * `draw_canvas` (Work Item 112), in-process to a Chat. The plugin's own server
 * offers them only outside the app, where they can only say the app isn't
 * running. A Terminal is a plain shell (Work Item 242), so a `claude` there is
 * outside the app.
 */
export const WINDOW_TOOLS_SERVER = 'project-manager'

/** The name T3 knows the app's MCP server by (Work Item 272). A dev build has its own, so it can run beside the installed app. */
export const t3ToolsServer = (devBuild: boolean) => (devBuild ? `${WINDOW_TOOLS_SERVER}-dev` : WINDOW_TOOLS_SERVER)

/** The app's tools that act on the window of the Chat that calls them, served by the app itself. */
export const WINDOW_TOOLS = [APP_TOOLS.openInApp, APP_TOOLS.drawCanvas] as const

/**
 * The tools on a Local Repo's Work Items (ADO #573), kept in the app's database.
 * The Chat serves them in-process for its window's Workspace; the plugin's own
 * server, outside the app, forwards them to the running app. Neither opens the
 * database itself.
 */
export const WORK_ITEM_TOOLS = [
  APP_TOOLS.listWorkItems,
  APP_TOOLS.getWorkItem,
  APP_TOOLS.createWorkItem,
  APP_TOOLS.updateWorkItem,
  APP_TOOLS.linkCalendarEvent,
] as const

export type WorkItemTool = (typeof WORK_ITEM_TOOLS)[number]

/** How the app runs a Work Item tool for a window's Chat: `caller` gives the Repo when the call names none. */
export type WorkItemToolHandler = (windowId: number, tool: WorkItemTool, args: unknown, caller: WindowToolCaller) => Promise<unknown>

export type WindowTool = (typeof WINDOW_TOOLS)[number]

/** What a call of each window tool asks for. */
export interface WindowToolArgs {
  [APP_TOOLS.openInApp]: OpenInAppArgs
  [APP_TOOLS.drawCanvas]: DrawCanvasArgs
}

/** The Chat a window tool was called from: its cwd, Workspace-relative (`''` for the Workspace root). */
export interface WindowToolCaller {
  folder: string
}

/** How the app runs each window tool for a window, as the Chat serves them. */
export type WindowToolHandlers = {
  [T in WindowTool]: (windowId: number, args: WindowToolArgs[T], caller: WindowToolCaller) => Promise<unknown>
}

/** The rule for a window tool, or a Work Item tool, as the app serves it to a Chat. */
export function windowToolRule(tool: WindowTool | WorkItemTool): string {
  return `mcp__${WINDOW_TOOLS_SERVER}__${tool}`
}

/**
 * Rules for the tools the app serves its Chats, pre-allowed so Claude never has
 * to ask: the Work Item tools, which only change a Local Repo's Work Items
 * through the app's own checks, and the window tools: `open_in_app`, and
 * `draw_canvas`, which writes only `.excalidraw` files inside the Workspace and
 * updates them by id, never swapping in a whole new scene. The plugin's own
 * server offers none of them when the app starts `claude`.
 */
export const PRE_ALLOWED_APP_TOOLS: readonly string[] = [...WORK_ITEM_TOOLS.map(windowToolRule), ...WINDOW_TOOLS.map(windowToolRule)]

/** What a Session's `open_in_app` call asks for; exactly one of `path`, `workItem`, `board` and `url`. */
export interface OpenInAppArgs {
  path?: string
  /** A web page, opened in a Browser Tab (Work Item 38). */
  url?: string
  workItem?: number
  /** The Repo `workItem` is in: a Repo's name, or `''` for the home repo. The calling Chat's Repo when left out. */
  repo?: string
  board?: boolean
  toSide?: boolean
}

/** What a Session's `draw_canvas` call asks for (Work Items 112, 113). */
export interface DrawCanvasArgs {
  /** The Canvas: a Workspace path ending in `.excalidraw`. */
  path: string
  /** Elements to add, or to replace by `id`. */
  elements?: DrawElement[]
  /** Ids on the Canvas to delete. */
  remove?: string[]
  /** A Mermaid flowchart to lay out and draw, in place of `elements` (Work Item 114). */
  mermaid?: string
  /** Open it in a Tab once drawn; true by default when the call changes something. */
  open?: boolean
}
