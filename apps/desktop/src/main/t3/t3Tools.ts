import { randomUUID, timingSafeEqual } from 'node:crypto'
import { chmodSync, mkdirSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs'
import { createServer, type IncomingMessage, type ServerResponse } from 'node:http'
import type { AddressInfo } from 'node:net'
import { isDeepStrictEqual } from 'node:util'
import { z } from 'zod'
import { authorization, instanceFile, isLive, readRoute, routeFiles, ROUTES_ENV, threadFile, toolCallSchema, type Route, type ToolOutcome } from '../../relay/routes'
import { RELAY_TOOLS } from '../../relay/tools'
import type { AppTool } from '../../shared/appPlugin'
import type { T3Client } from './t3Client'

/** The window a Chat's Tab is in, and the Chat's folder, Workspace-relative. */
export interface ShownChat {
  windowId: number
  folder: string
}

/** How the app runs each of its tools for a Chat. The arguments have been checked against the tool's own input. */
export type AppToolRunners = Record<AppTool, (chat: ShownChat, args: unknown) => Promise<unknown>>

export interface T3ToolsOptions {
  /** The private folder for the route files. */
  folder: string
  /** The name the relay is registered under in T3: a dev build has its own. */
  serverName: string
  /** The app's own executable, run as Node, and the relay's script. */
  executable: string
  script: string
  run: AppToolRunners
}

const REQUEST_TIMEOUT_MS = 30_000
/** How long a call has to arrive whole; as long as the relay waits for its answer. */
const CALL_ARRIVES_WITHIN_MS = 35_000
const MAX_CALL_BYTES = 1024 * 1024

const mcpServerSchema = z.object({
  enabled: z.boolean(),
  transport: z.object({ type: z.string(), command: z.string(), args: z.array(z.string()), env: z.array(z.object({ name: z.string(), value: z.string() })) }),
})
const settingsSchema = z.object({ settings: z.object({ mcpServers: z.record(z.string(), z.unknown()).default({}) }) })

/**
 * The app's tools for Chats on T3 (spec §5, ADR 0012): registers the relay as one MCP server of the user's T3,
 * off by default and switched on in each Chat's thread, and runs the calls the relay forwards. A route file for
 * each thread a Tab here shows leads the relay to this app instance; which window, Workspace and folder a call
 * is for is known only here. Apart from `clearStale`, does nothing until the app first connects to T3 or shows a Chat on it.
 */
export function createT3Tools({ folder, serverName, executable, script, run }: T3ToolsOptions) {
  const token: string = randomUUID()
  const shown = new Map<string, ShownChat>()
  const instance = instanceFile(folder, randomUUID())
  const server = createServer({ requestTimeout: CALL_ARRIVES_WITHIN_MS }, (request, response) => void serve(request, response))
  let starting: Promise<Route | undefined> | undefined
  let closed = false

  /** Starts the loopback server once; undefined when it can't, and then Claude is told that the app isn't running. */
  const start = () => (starting ??= listen().catch((error: unknown) => void console.error("The app's tools can't be served to Chats on T3:", error)))

  async function listen(): Promise<Route | undefined> {
    mkdirSync(folder, { recursive: true, mode: 0o700 })
    // The mode above is only for a folder made just now.
    chmodSync(folder, 0o700)
    await clearStale()
    if (closed) return undefined
    await new Promise<void>((done, fail) => server.once('error', fail).listen(0, '127.0.0.1', done))
    if (closed) return void server.close()
    // Neither keeps the app from quitting.
    server.unref()
    const route = { port: (server.address() as AddressInfo).port, token }
    write(instance, route)
    return route
  }

  let clearing: Promise<void> | undefined
  /** Removes what an instance that crashed left, once. Another one running beside this one keeps its own. */
  const clearStale = () => (clearing ??= removeStale().catch((error: unknown) => console.error("Route files a crash left couldn't be removed:", error)))

  async function removeStale() {
    const files = await routeFiles(folder)
    await Promise.all(
      files.map(async (file) => {
        const found = await readRoute(file)
        if (!found) rmSync(file, { force: true })
        else if (!(await isLive(found))) removeOwn(file, found.token)
      }),
    )
  }

  /** Whole or not at all, since the relay may read it at any moment; readable by the user alone. */
  function write(file: string, content: Route) {
    const temporary = `${file}.${token}.tmp`
    writeFileSync(temporary, JSON.stringify(content), { mode: 0o600 })
    renameSync(temporary, file)
  }

  const tokenIn = (file: string): unknown => {
    try {
      return JSON.parse(readFileSync(file, 'utf8')).token
    } catch {
      return undefined
    }
  }

  /** Removes a file unless another instance has written it since. */
  function removeOwn(file: string, own = token) {
    if (tokenIn(file) === own) rmSync(file, { force: true })
  }

  const expected = Buffer.from(authorization({ port: 0, token }))
  function isAuthorized(request: IncomingMessage): boolean {
    const given = Buffer.from(request.headers.authorization ?? '')
    return given.length === expected.length && timingSafeEqual(given, expected)
  }

  async function serve(request: IncomingMessage, response: ServerResponse) {
    if (!isAuthorized(request)) return void response.writeHead(403).end()
    if (request.method === 'GET') return void response.writeHead(204).end()
    if (request.method !== 'POST') return void response.writeHead(405, { allow: 'GET, POST' }).end()
    try {
      const chunks: Buffer[] = []
      let bytes = 0
      // One too large is read to its end but not kept, so the relay gets the answer rather than a broken connection.
      for await (const chunk of request as AsyncIterable<Buffer>) if ((bytes += chunk.length) <= MAX_CALL_BYTES) chunks.push(chunk)
      if (bytes > MAX_CALL_BYTES) return void response.writeHead(413).end()
      const { threadId, tool, args } = toolCallSchema.parse(JSON.parse(Buffer.concat(chunks).toString('utf8')))
      const chat = shown.get(threadId)
      if (!chat) return void response.writeHead(404).end()
      const outcome = await outcomeOf(chat, tool, args)
      response.setHeader('content-type', 'application/json').end(JSON.stringify(outcome))
    } catch (error) {
      console.error("A call of one of the app's tools couldn't be read:", error)
      response.writeHead(400).end()
    }
  }

  async function outcomeOf(chat: ShownChat, tool: string, args: unknown): Promise<ToolOutcome> {
    try {
      if (!isAppTool(tool)) throw new Error(`Project Manager has no tool ${tool}.`)
      // Strict, as the relay is: a field the tool doesn't take is refused, not dropped.
      const checked = z.strictObject(RELAY_TOOLS[tool].input).safeParse(args)
      if (!checked.success) throw new Error(z.prettifyError(checked.error))
      return { result: await run[tool](chat, checked.data) }
    } catch (error) {
      return { error: error instanceof Error ? error.message : String(error) }
    }
  }

  const wanted = {
    enabled: false,
    transport: {
      type: 'stdio',
      command: executable,
      args: [script],
      env: [
        { name: 'ELECTRON_RUN_AS_NODE', value: '1' },
        { name: ROUTES_ENV, value: folder },
      ],
    },
  }

  /** Has T3 know the relay as this app would run it now. T3 merges servers by name, so the user's own are left alone. */
  async function register(client: Pick<T3Client, 'request'>) {
    const request = (method: string, payload: object = {}) => client.request(method, payload, { signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS) })
    const { mcpServers } = settingsSchema.parse(await request('server.getConfig')).settings
    if (isDeepStrictEqual(mcpServerSchema.safeParse(mcpServers[serverName]).data, wanted)) return
    await request('server.updateSettings', { patch: { mcpServers: { [serverName]: wanted } } })
  }

  /** A Tab shows the thread's Chat: its calls come here now, wherever they went before. */
  async function show(threadId: string, chat: ShownChat): Promise<void> {
    shown.set(threadId, chat)
    const route = await start()
    if (!route || shown.get(threadId) !== chat) return
    try {
      write(threadFile(folder, threadId), route)
    } catch (error) {
      // The Chat works all the same; its tools say it isn't open.
      console.error("The app's tools can't be reached from a Chat on T3:", error)
    }
  }

  const registered = new WeakMap<object, Promise<void>>()
  const rule = `mcp__${serverName}__`

  return {
    /** For the app's launch, whether or not its Chats are on T3. */
    clearStale,
    /** What `thread.create` takes to give a Chat's thread the app's tools. */
    toolOverrides: { mcpServers: { [serverName]: true } },
    /** Whether a tool, by the name Claude calls it, is one of this server's own, which need no approval. */
    isOwn: (toolName: string) => toolName.startsWith(rule) && isAppTool(toolName.slice(rule.length)),

    /** Gets the tools ready on a new connection to T3. A failure is logged, and tried again when next asked: the Chat works without them. */
    async ready(client: Pick<T3Client, 'request'>): Promise<void> {
      let done = registered.get(client)
      if (!done) registered.set(client, (done = Promise.all([start(), register(client)]).then(() => {})))
      await done.catch((error: unknown) => {
        registered.delete(client)
        console.error("The app's tools couldn't be registered with T3:", error)
      })
    },

    show,
    /** Makes sure the calls of a thread shown here still get somewhere: they don't once another app instance that showed the Chat for a while has closed it. */
    async keep(threadId: string, chat: ShownChat): Promise<void> {
      if (!shown.has(threadId) || tokenIn(threadFile(folder, threadId)) === undefined) await show(threadId, chat)
    },
    /** The thread's Tab is gone. */
    hide(threadId: string) {
      if (shown.delete(threadId)) removeOwn(threadFile(folder, threadId))
    },
    /** For the app's quit: from here on, the relay says that the app isn't running. */
    close() {
      if (closed) return
      closed = true
      for (const threadId of shown.keys()) removeOwn(threadFile(folder, threadId))
      shown.clear()
      removeOwn(instance)
      server.close()
      server.closeAllConnections()
    },
  }
}

export type T3Tools = ReturnType<typeof createT3Tools>

const isAppTool = (name: string): name is AppTool => Object.hasOwn(RELAY_TOOLS, name)
