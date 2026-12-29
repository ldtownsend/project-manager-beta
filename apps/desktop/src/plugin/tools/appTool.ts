import type { z } from 'zod'
import type { AppTool } from '../../shared/appPlugin'

/** What a window tool says outside the app: there is no window to open it in. */
export const APP_NOT_RUNNING =
  'Project Manager isn’t running this session, so there is no window to open it in. Tell the user where to find it instead.'

/**
 * One of the app's tools, as the plugin's server offers it. `run` returns the
 * result, sent to Claude as JSON, or throws: the error's message goes back as
 * the tool's error. Add a tool by listing its definition in appToolsServer.ts.
 */
export interface AppToolDefinition<Shape extends z.ZodRawShape> {
  name: AppTool
  description: string
  input: Shape
  run(args: z.infer<z.ZodObject<Shape>>): Promise<unknown>
}

/**
 * A window tool's `run` in the plugin's own server, which offers the window
 * tools only outside the app: there is no window there, so each call fails
 * with `notRunning`. In the app, the Chat serves them itself (#47).
 */
export function notInApp(notRunning = APP_NOT_RUNNING) {
  return (): Promise<unknown> => Promise.reject(new Error(notRunning))
}
