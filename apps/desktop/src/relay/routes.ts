// How the T3 relay finds the app window showing a Chat (Work Item 272, ADR 0012): small files in one private
// folder of the app's data. The app writes them; the relay, a process of its own, only reads them.
//
// `<thread id>.json`  the app instance showing that thread's Chat in a Tab.
// `@<id>.json`        an app instance that is running, so "no Tab shows it" can be told from "the app is closed".

import { readdir, readFile } from 'node:fs/promises'
import { join } from 'node:path'
import { z } from 'zod'

/** The environment variable that names the folder to the relay. */
export const ROUTES_ENV = 'PROJECT_MANAGER_TOOL_ROUTES'

/** An app instance's loopback server, and the token it asks for; both are made anew each launch. */
const routeSchema = z.object({ port: z.number().int().positive(), token: z.string().min(1) })
export type Route = z.infer<typeof routeSchema>

/** What the relay asks of the app. It answers with the tool's outcome. */
export const toolCallSchema = z.object({ threadId: z.string(), tool: z.string(), args: z.unknown() })
export type ToolCall = z.infer<typeof toolCallSchema>
export const toolOutcomeSchema = z.union([z.object({ error: z.string() }), z.object({ result: z.unknown() })])
export type ToolOutcome = z.infer<typeof toolOutcomeSchema>

/** A thread's route file. The id is escaped, so it names a file in the folder whatever it holds, and never an instance's. */
export const threadFile = (folder: string, threadId: string) => join(folder, `${encodeURIComponent(threadId)}.json`)
export const instanceFile = (folder: string, id: string) => join(folder, `@${id}.json`)

/** Every route file in the folder: the threads', or only the running instances'. */
export async function routeFiles(folder: string, { instances = false } = {}): Promise<string[]> {
  const names = await readdir(folder).catch(() => [])
  return names.filter((name) => name.endsWith('.json') && (!instances || name.startsWith('@'))).map((name) => join(folder, name))
}

export async function readRoute(file: string): Promise<Route | undefined> {
  try {
    return routeSchema.parse(JSON.parse(await readFile(file, 'utf8')))
  } catch {
    return undefined
  }
}

const PROBE_TIMEOUT_MS = 2_000

export const routeUrl = ({ port }: Route) => `http://127.0.0.1:${port}/`
export const authorization = ({ token }: Route) => `Bearer ${token}`

/** Whether the app instance a route names still runs. One too busy to answer in time does; another program on its old port doesn't know the token. */
export async function isLive(route: Route): Promise<boolean> {
  try {
    const response = await fetch(routeUrl(route), { headers: { authorization: authorization(route) }, redirect: 'error', signal: AbortSignal.timeout(PROBE_TIMEOUT_MS) })
    return response.status === 204
  } catch (error) {
    return error instanceof Error && error.name === 'TimeoutError'
  }
}
