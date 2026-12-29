// The T3 relay (Work Item 272, ADR 0012): the stdio MCP server `project-manager`, which T3 starts for a thread to
// serve the app's tools to whichever Provider runs in it. It runs as plain Node, a process of its own, and does
// nothing itself: each call goes to the app instance whose window shows the thread's Chat.

import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js'
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js'
import { z } from 'zod'
import { APP_PLUGIN_NAME, type AppTool } from '../shared/appPlugin'
import { authorization, isLive, readRoute, routeFiles, ROUTES_ENV, routeUrl, threadFile, toolOutcomeSchema, type Route, type ToolCall, type ToolOutcome } from './routes'
import { RELAY_TOOLS } from './tools'

const NOT_OPEN = 'Open this Chat in Project Manager to use this tool'
const NOT_RUNNING = "Project Manager isn't running"
const NO_ANSWER = "Project Manager didn't answer in time. The tool may still have done its work, so check before calling it again."
const TOO_LARGE = 'The call is too large: Project Manager takes up to 1 MiB. Split it into smaller calls.'
/** Longer than the app gives a window to draw a Canvas, so that its own answer comes first. */
const CALL_TIMEOUT_MS = 35_000

/** Has the app instance a route names run the call; undefined when that instance is gone, or no longer shows the Chat. */
async function ask(route: Route, call: ToolCall): Promise<ToolOutcome | undefined> {
  try {
    const response = await fetch(routeUrl(route), {
      method: 'POST',
      headers: { authorization: authorization(route), 'content-type': 'application/json' },
      body: JSON.stringify(call),
      redirect: 'error',
      signal: AbortSignal.timeout(CALL_TIMEOUT_MS),
    })
    if (response.status === 413) return { error: TOO_LARGE }
    return response.ok ? toolOutcomeSchema.parse(await response.json()) : undefined
  } catch (error) {
    return error instanceof Error && error.name === 'TimeoutError' ? { error: NO_ANSWER } : undefined
  }
}

async function appRuns(folder: string): Promise<boolean> {
  const instances = await Promise.all((await routeFiles(folder, { instances: true })).map(readRoute))
  return (await Promise.all(instances.map((route) => route !== undefined && isLive(route)))).includes(true)
}

async function run(tool: AppTool, args: unknown): Promise<unknown> {
  const folder = process.env[ROUTES_ENV]
  // T3 gives it to every server it starts for a thread.
  const threadId = process.env.T3CODE_THREAD_ID
  if (!folder) throw new Error(NOT_RUNNING)
  // Read for each call: the Chat may have moved to another window since the last.
  const route = threadId ? await readRoute(threadFile(folder, threadId)) : undefined
  const outcome = route && (await ask(route, { threadId: threadId!, tool, args }))
  if (!outcome) throw new Error((await appRuns(folder)) ? NOT_OPEN : NOT_RUNNING)
  if ('error' in outcome) throw new Error(outcome.error)
  return outcome.result
}

const server = new McpServer({ name: APP_PLUGIN_NAME, version: '0.1.0' })
for (const [name, { description, input }] of Object.entries(RELAY_TOOLS)) {
  // Strict, so a field the tool doesn't take is refused rather than dropped: a Repo given under the wrong name would land on the Chat's own.
  server.registerTool(name, { description, inputSchema: z.strictObject(input) }, async (args) => {
    try {
      return { content: [{ type: 'text', text: JSON.stringify(await run(name as AppTool, args)) }] }
    } catch (error) {
      return { isError: true, content: [{ type: 'text', text: error instanceof Error ? error.message : String(error) }] }
    }
  })
}
await server.connect(new StdioServerTransport())
