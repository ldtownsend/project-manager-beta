import { realpath } from 'node:fs/promises'
import { isAbsolute, join, relative, resolve, sep } from 'node:path'
import { setTimeout as sleep } from 'node:timers/promises'
import { WORKSPACE_SETTINGS_FILE, type ApiEvent, type ApiEvents, type ChatBackendId, type ChatEvent, type DesktopApi } from '../shared/api'
import {
  APP_TOOLS,
  t3ToolsServer,
  WORK_ITEM_TOOLS,
  type DrawCanvasArgs,
  type OpenInAppArgs,
  type WindowToolCaller,
  type WindowToolHandlers,
  type WorkItemTool,
} from '../shared/appPlugin'
import { resolveRepoWorkItems, type WorkItemsSettings } from '../shared/workItemsBackend'
import { createWorkItemSync, type PushDelays, type SyncTimers } from './workItemSync'
import { createAdoClient } from './adoClient'
import { adoApi } from './api/ado'
import { appApi } from './api/app'
import { createAzRunner, type AzRunner } from './azRunner'
import { calendarApi } from './api/calendar'
import { connectionsApi } from './api/connections'
import { azureSpeechConnections } from './azureSpeechConnections'
import { calendarConnections } from './calendarConnections'
import { createConnectionsService } from './connections'
import { chatApi } from './api/chat'
import { chatProviderApi } from './api/chatProvider'
import { createBackendContext, windowContext } from './api/context'
import { imagesApi } from './api/images'
import { layoutApi } from './api/layout'
import { linksApi } from './api/links'
import { canvasesApi, notesApi, spreadsheetsApi } from './api/notes'
import { searchApi } from './api/search'
import { terminalApi } from './api/terminal'
import { workItemPath } from '../shared/workItems'
import { sqliteWorkItems } from './sqliteWorkItems'
import { runWorkItemTool, serveWorkItemTools } from './workItemTools'
import { locate } from './fileSystem'
import { chatRepoOf, inMainCheckout, repoOfPath } from './repos'
import { workItemsApi } from './api/workItems'
import { workspaceApi } from './api/workspace'
import { appPluginLaunch } from './appPlugin'
import { createCalendarService, plainSecrets, type SecretStore } from './calendarAccounts'
import type { fetchAccountEvents } from './calendarFeeds'
import type { GoogleEndpoints } from './googleCalendar'
import { chatBackendId } from '../shared/chatBackend'
import { createChats } from './chat'
import { createChatBackends } from './chatBackend'
import { createT3Chats } from './t3Chat'
import { createCanvasDrawing } from './drawCanvas'
import { openedReply, openInAppItem } from './openInApp'
import { readAloudApi } from './api/readAloud'
import { createReadAloudService } from './readAloud'
import type { LocalVoiceEngine } from './localVoice'
import type { LocalModelSource } from './localVoiceModel'
import { cliWarningDismissal, type WindowBounds } from './stateStore'
import type { GitHub } from './newRepo'
import type { T3Client } from './t3/t3Client'
import { createT3Connection, type T3Connection, type T3ConnectionOptions } from './t3/t3Connection'
import { createT3Projects, INSTRUCTION_FILES } from './t3/t3Projects'
import { createT3Providers } from './t3/t3Providers'
import { createT3Tools, type AppToolRunners, type ShownChat } from './t3/t3Tools'
import { createThreadWorkspaces } from './t3/threadWorkspaces'
import { createTerminals } from './terminals'
import type { BuildTreeOptions } from './workspaceTree'
import { resolveWorkspaceFileUrl } from './workspaceFiles'
import { openWorkItemDb, WORK_ITEMS_DB_FILE, type WorkItemDb } from './workItemDb'

/** What the backend needs from Electron's windows; faked in tests. */
export interface WindowHost {
  /** Opens a new window and returns its id. The backend then gives it the Workspace. */
  openWindow(workspacePath: string): number
  focusWindow(windowId: number): void
  /** A window now holds a Workspace: restore its saved size and show the Workspace. */
  workspaceOpened(windowId: number, workspacePath: string): void
  /** Pushes an event to a window's renderer (`window.desktop.on`). */
  send<E extends ApiEvent>(windowId: number, event: E, payload: ApiEvents[E]): void
}

export interface BackendOptions {
  userDataDir: string
  host: WindowHost
  /** Shows the system folder picker; resolves to null when cancelled. */
  pickFolder(): Promise<string | null>
  /** Replaces file operations, to simulate slow cloud-only files in tests. */
  fs?: BuildTreeOptions['fs']
  readTimeoutMs?: number
  /** The environment `claude` is found in and started from; the app's own by default. */
  env?: NodeJS.ProcessEnv
  /** The Claude Code version the Agent SDK was built against, for the Chat's version warning. */
  claudeSdkVersion?: string
  /** How long Stop waits for Claude Code to confirm an interrupt before ending the Session (Work Item 103); 5s by default. */
  interruptTimeoutMs?: number
  /** Hands a URL to the system (Electron's `shell.openExternal`), e.g. `vscode://file/…`. */
  openExternal?: (url: string) => Promise<void>
  /**
   * Opens a file (absolute path) in the system's default app for it (Electron's
   * `shell.openPath`); rejects with the system's reason when it can't.
   */
  openPath?: (fullPath: string) => Promise<void>
  /** Moves a file (absolute path) to the OS trash (Electron's `shell.trashItem`); stubbed in tests. */
  trashItem?: (fullPath: string) => Promise<void>
  /** Shows a file or folder (absolute path) in the system's file manager (Electron's `shell.showItemInFolder`). */
  showInFolder?: (fullPath: string) => void
  /**
   * Open in VS Code (Work Item 214): opens a file or folder (absolute path) in
   * VS Code, `openInVSCode` in `./vsCode` in the app; rejects saying why when it can't. Stubbed in tests.
   */
  launchVSCode?: (fullPath: string) => Promise<void>
  /** Puts text on the system clipboard (Electron's `clipboard.writeText`). */
  copyText?: (text: string) => void
  /** Empties the Browser Tabs' session (`persist:browser`): cookies, storage and cache. Absent in tests without Electron. */
  clearBrowsingData?: () => Promise<void>
  /**
   * The main text of the page in a Browser Tab's guest (Work Item 39), by its
   * webContents id; null when there is no such guest or it can't be read.
   * Absent in tests without Electron, where a Browser Tab chip has no text.
   */
  pageText?: (guestId: number) => Promise<string | null>
  /** Takes the app's shortcuts a Browser Tab's page passes on (Work Item 32). Absent in tests without Electron. */
  setBrowserShortcuts?: (shortcuts: string[]) => void
  /** Shows a file a Browser Tab downloaded in the system's file manager (Work Item 36); ignores any other path. Absent in tests without Electron. */
  showDownload?: (path: string) => void
  /** Where Calendar account secrets and the Azure Speech key are kept (Electron's safeStorage); plain in tests. */
  secrets?: SecretStore
  /** Stands in for Azure Speech (Work Item 152): a fake server in tests, the real service otherwise. */
  azureSpeechUrl?: string
  /** How much audio Read aloud keeps (Work Item 190); 0 keeps none, as end-to-end tests that change the fake's audio between reads need. */
  speechCacheBytes?: number
  /** The local voice's engine (Work Item 147): Kokoro by default, a fake in tests. */
  localVoiceEngine?: LocalVoiceEngine
  /** Where the local voice's model is downloaded from: the real one by default, a fake server in tests. */
  localModelSource?: LocalModelSource
  /** Fetches a Calendar account's events; the real feeds by default. */
  fetchEvents?: typeof fetchAccountEvents
  /** How often Calendar accounts are refetched while a Calendar Tab shows. */
  calendarPollMs?: number
  /**
   * The clock: every decision or stamp the backend takes from the current
   * time (the Calendar cache, Work Item `created`/`updated`, the recent list)
   * reads it here. The machine clock by default; tests pin it (CODING_STANDARDS.md).
   */
  now?: () => Date
  /** Google's endpoints for Google Calendar accounts (Work Item 51): the real ones by default, a fake server in tests. */
  googleEndpoints?: GoogleEndpoints
  /** How long a window has to convert a `draw_canvas` drawing (Work Item 112); 30s by default. */
  drawTimeoutMs?: number
  /** GitHub for New repo… (Work Item 207): the installed `gh` by default; a fake in tests, which never reach the real one. */
  github?: GitHub
  /** Runs the `az` CLI for Azure DevOps (ADO #568): the installed one by default; a fake in tests, which never reach Azure. */
  az?: AzRunner
  /** The sync engine's debounce and poll timers; the real ones by default, so a test can step them. */
  syncTimers?: SyncTimers
  /** How long text edits wait before the sync pushes them (ADO #582); the engine's own by default. */
  syncPushDelays?: PushDelays
  /**
   * Whether to answer the plugin's Work Item tools from a `claude` outside the app (ADO #573), over a
   * socket named in `userData`. On in the app; tests that need it turn it on.
   */
  serveWorkItemTools?: boolean
  /** Whether this is a dev build, which registers its tools with T3 under a name of its own (Work Item 272). */
  devBuild?: boolean
  /** The app's own executable, which T3 runs as Node for the app's tools; this process's by default. */
  appExecutable?: string
  /** Stands in for the user's own T3 home and T3 app (Work Item 264): throwaway ones in tests, the real ones otherwise. */
  t3?: Partial<T3ConnectionOptions>
  /** Stands in for the connection to T3 the Chats and their projects go through (Work Item 267): T3's projects in memory in tests. */
  t3Client?: () => Promise<Pick<T3Client, 'request'>>
}

/** The relay's script (relay.vite.config.ts), in the app's own folder: from out/main when built and src/main in tests alike. */
// TODO: a packaged build must ship it unpacked and resolve it there: `.replace('app.asar', 'app.asar.unpacked')`.
export const TOOLS_RELAY = resolve(__dirname, '../../out/relay/tools-relay.mjs')

/** How long quitting waits for T3 to be told to stop the Chats' turns. */
const T3_STOPS_WITHIN_MS = 2000

/**
 * The desktop backend: the shared context and services, and each window's
 * `DesktopApi` assembled from the API groups in `./api/`, one module each.
 */
export function createBackend(options: BackendOptions) {
  const shared = createBackendContext(options, {
    async opened(root) {
      await t3Projects.mount(root)
      onT3('The Agent Workspace', () => t3Projects.instructionsChanged(root))
    },
    changed: (root, paths) => {
      if (paths.some((path) => INSTRUCTION_FILES.includes(path))) onT3('The Agent Workspace', () => t3Projects.instructionsChanged(root))
      if (paths.includes(WORKSPACE_SETTINGS_FILE)) onT3("The Chats' tracked folders", () => t3Projects.reposChanged(root))
    },
    workItemsSettings: configureSync,
  })
  const { store, windows, openWindows, now } = shared
  const plugin = appPluginLaunch(options.userDataDir)
  const workItemDb = openWorkItemDbOrNull(join(options.userDataDir, WORK_ITEMS_DB_FILE), now)
  const calendar = createCalendarService({
    store,
    cacheDir: options.userDataDir,
    secrets: options.secrets ?? plainSecrets,
    fetchEvents: options.fetchEvents,
    pollMs: options.calendarPollMs,
    now,
    googleEndpoints: options.googleEndpoints,
    openExternal: options.openExternal,
    onChanged: () => {
      for (const windowId of windows.keys()) {
        options.host.send(windowId, 'calendar.changed', {})
      }
      // Accounts are Connections too (Work Item 165): a fetch ending changes a Connection's status, which every window shows.
      for (const windowId of openWindows) options.host.send(windowId, 'connections.changed', {})
    },
  })
  const readAloud = createReadAloudService({
    store,
    secrets: options.secrets ?? plainSecrets,
    azureSpeechUrl: options.azureSpeechUrl,
    speechCacheBytes: options.speechCacheBytes,
    userDataDir: options.userDataDir,
    localVoiceEngine: options.localVoiceEngine,
    localModelSource: options.localModelSource,
    onChanged: (settings) => {
      for (const windowId of openWindows) options.host.send(windowId, 'readAloud.changed', settings)
    },
  })
  const connections = createConnectionsService({
    // Azure Speech is a Connection too (Work Item 167); its record stays with Read aloud.
    handlers: [calendarConnections(calendar), azureSpeechConnections(readAloud)],
    secretsInfo: () => (options.secrets ?? plainSecrets).info(),
    onChanged: () => {
      for (const windowId of openWindows) options.host.send(windowId, 'connections.changed', {})
    },
  })
  const ado = createAdoClient(options.az ?? createAzRunner(options.env ?? process.env))
  const syncs = new Map<number, { key: string; engine: ReturnType<typeof createWorkItemSync> }>()
  let quitting = false

  function configureSync(id: number, settings: WorkItemsSettings) {
    if (!workItemDb || quitting) return
    const repos = [...new Set(['', ...Object.keys(settings.repos)])].map(repoKey => ({ repoKey, config: resolveRepoWorkItems(settings, repoKey) }))
    const key = JSON.stringify(repos)
    const current = syncs.get(id)
    if (current?.key === key) return
    const changed = (event: ApiEvents['workItems.sync.changed'] = {}) => {
      if (!syncs.has(id)) return
      const { rekeyed } = event
      const row = rekeyed && workItemDb.items.get(rekeyed.to)
      // The Repo as this window names it, which the worker that created it knows.
      const repo = rekeyed?.repo ?? row?.repo ?? ''
      options.host.send(id, 'workItems.sync.changed', row && rekeyed
        ? { rekeyed: { ...rekeyed, repo, path: workItemPath(row.remoteId, row.title, repo) } }
        : event)
    }
    const engine = current?.engine ?? createWorkItemSync({ db: workItemDb, ado, now, timers: options.syncTimers, pushDelays: options.syncPushDelays, changed })
    syncs.set(id, { key, engine })
    void engine.open(repos)
    if (current && !engine.status().length) changed()
  }

  let localChangeBatch: { uids: Set<string>; paths: Set<string>; broad: boolean } | null = null
  function notifyLocalChanged(change?: { uids?: string[]; paths?: string[] }) {
    if (!localChangeBatch) {
      localChangeBatch = { uids: new Set(), paths: new Set(), broad: false }
      queueMicrotask(() => {
        const batch = localChangeBatch
        localChangeBatch = null
        if (!batch || quitting) return
        const payload: ApiEvents['workItems.sync.changed'] = batch.broad
          ? {}
          : { uids: [...batch.uids], paths: [...batch.paths] }
        for (const window of windows.keys()) options.host.send(window, 'workItems.sync.changed', payload)
      })
    }
    if (!change || (change.uids === undefined && change.paths === undefined)) {
      localChangeBatch.broad = true
    } else {
      for (const uid of change.uids ?? []) localChangeBatch.uids.add(uid)
      for (const path of change.paths ?? []) localChangeBatch.paths.add(path)
    }
  }

  function items(id: number) {
    const root = shared.requireWorkspace(id).path
    return sqliteWorkItems(root, {
      db: workItemDb, now, sync: () => syncs.get(id)?.engine,
      changed: notifyLocalChanged,
    })
  }

  function optionalItems(id: number) {
    return workItemDb?.isOpen() ? items(id) : Promise.resolve(null)
  }

  function syncApi(id: number): DesktopApi['workItems']['sync'] {
    function engine() {
      const sync = syncs.get(id)?.engine
      if (!sync) throw new Error('Work Item sync is unavailable.')
      return sync
    }
    return {
      status: async () => syncs.get(id)?.engine.status() ?? [],
      syncNow: async () => engine().syncNow(),
      // A Local Work Item, or a Workspace with no sync, has nothing to flush.
      flush: async uid => syncs.get(id)?.engine.flush(uid),
      retry: async uid => engine().retry(uid),
      revert: async uid => engine().revert(uid),
    }
  }

  /** Claude's `open_in_app` from one of a window's Chats (#47): the window opens it by the tab-opening rule. */
  async function openInApp(windowId: number, args: OpenInAppArgs, caller: WindowToolCaller) {
    if (args.workItem !== undefined && !workItemDb?.isOpen()) await items(windowId)
    const item = await openInAppItem(shared.requireWorkspace(windowId).path, args, { ...options, items: () => optionalItems(windowId) }, caller)
    options.host.send(windowId, 'shell.open', { item, toSide: args.toSide === true })
    return openedReply(item)
  }
  /** A Work Item tool from one of a window's Chats: the Repo it names, else the Chat's own. */
  async function workItemTool(windowId: number, tool: WorkItemTool, args: unknown, caller: WindowToolCaller) {
    const store = await items(windowId)
    return runWorkItemTool(store, tool, args, () => chatRepoOf(store.found, caller.folder))
  }

  /**
   * A Work Item tool from the plugin's own server, outside the app: answered by
   * the window whose Workspace, or one of its Repos, holds `folder`, which then
   * names the Repo a call naming none is about, as a Chat's folder does
   * (`repoOfPath`): a subfolder is its Repo's, and so is a git worktree of it,
   * inside the Workspace or anywhere else. The innermost match wins, so a
   * Repo open as its own Workspace too answers for itself.
   */
  async function workItemToolFrom(folder: string, tool: WorkItemTool, args: unknown) {
    const real = (path: string) => realpath(path).catch(() => path)
    const wanted = await real(folder)
    const main = await inMainCheckout(wanted)
    for (const place of main ? [wanted, await real(main)] : [wanted]) {
      let best: { at: string; store: Awaited<ReturnType<typeof items>>; repo: string } | undefined
      for (const [windowId, workspace] of windows) {
        const store = await items(windowId)
        const roots = [{ repo: null as string | null, at: await real(workspace.path) }]
        for (const repo of store.found) roots.push({ repo: repo.path, at: await real(locate(workspace.path, repo.path)) })
        for (const { repo, at } of roots) {
          const within = relative(at, place)
          if (within === '..' || within.startsWith(`..${sep}`) || isAbsolute(within)) continue
          if (best && best.at.length >= at.length) continue
          best = { at, store, repo: repo ?? repoOfPath(store.found, within.split(sep).join('/')) }
        }
      }
      if (best) return runWorkItemTool(best.store, tool, args, best.repo)
    }
    throw new Error(`${folder} isn’t open in Project Manager. Ask the user to open its Workspace there, then try again.`)
  }
  const toolEndpoint = !options.serveWorkItemTools ? null : serveWorkItemTools(options.userDataDir, workItemToolFrom)

  const drawing = createCanvasDrawing(shared, { timeoutMs: options.drawTimeoutMs })
  /** The app's window tools, which a window's Chats call. */
  const windowTools: WindowToolHandlers = { [APP_TOOLS.openInApp]: openInApp, [APP_TOOLS.drawCanvas]: drawing.drawCanvas }
  const terminals = createTerminals({
    env: options.env ?? process.env,
    send: (windowId, event, payload) => options.host.send(windowId, event, payload),
  })
  /** Sends a Chat's events to its window. A Session is named with its backend, which its tab keeps with it. */
  const emitFrom = (backend: ChatBackendId) => (windowId: number, chatId: string, event: ChatEvent) =>
    options.host.send(windowId, 'chat.event', { chatId, event: event.type === 'session' ? { ...event, backend } : event })
  const agentSdkChats = createChats(
    { env: options.env ?? process.env, sdkVersion: options.claudeSdkVersion ?? '0.0.0', plugin, windowTools, workItemTool, interruptTimeoutMs: options.interruptTimeoutMs },
    emitFrom('agentSdk'),
  )
  const chosenBackend = async () => chatBackendId((await store.load()).settings?.chatBackend)

  let t3: T3Connection | undefined
  let t3Closed: Promise<void> | undefined
  /** The connection to the user's T3 Code. Made on first use: the Agent SDK Chat never looks for `t3` or starts it. */
  const t3Connection = (): T3Connection => {
    if (t3) return t3
    t3 = createT3Connection({ dataDir: join(options.userDataDir, 't3'), env: options.env ?? process.env, ...options.t3 })
    t3.onStatus((status) => {
      for (const windowId of openWindows) options.host.send(windowId, 't3.status', status)
    })
    return t3
  }

  const t3Tools = createT3Tools({
    folder: join(options.userDataDir, 't3', 'tool-routes'),
    serverName: t3ToolsServer(options.devBuild ?? false),
    executable: options.appExecutable ?? process.execPath,
    script: TOOLS_RELAY,
    run: {
      // The Work Item tools, as a Chat on the Agent SDK gets them in-process: the same store and checks, an Azure DevOps Repo's refused.
      ...(Object.fromEntries(
        WORK_ITEM_TOOLS.map((tool) => [tool, ({ windowId, folder }: ShownChat, args: unknown) => workItemTool(windowId, tool, args, { folder })]),
      ) as Pick<AppToolRunners, WorkItemTool>),
      [APP_TOOLS.openInApp]: ({ windowId, folder }, args) => openInApp(windowId, args as OpenInAppArgs, { folder }),
      [APP_TOOLS.drawCanvas]: ({ windowId }, args) => drawing.drawCanvas(windowId, args as DrawCanvasArgs),
    },
  })
  const t3Client =
    options.t3Client ??
    (async () => {
      const client = await t3Connection().connection()
      await t3Tools.ready(client)
      return client
    })
  void t3Tools.clearStale()
  const t3Projects = createT3Projects({ dataDir: options.userDataDir, connection: t3Client, repos: options, writing: shared.beginOwnWriteIn })
  const t3Providers = createT3Providers({
    connection: t3Client,
    openExternal: async (url) => {
      if (!options.openExternal) throw new Error('This app can’t open a browser.')
      await options.openExternal(url)
    },
    dismissal: cliWarningDismissal(store),
    onChanged: (state) => {
      for (const windowId of openWindows) options.host.send(windowId, 'chatProvider.changed', state)
    },
  })
  const t3Chats = createT3Chats(
    {
      connection: t3Client,
      projects: t3Projects,
      tools: t3Tools,
      workspaces: createThreadWorkspaces(join(options.userDataDir, 't3', 'thread-workspaces')),
      signIn: t3Providers,
      interruptTimeoutMs: options.interruptTimeoutMs,
    },
    emitFrom('t3'),
  )
  const chatBackends = createChatBackends({ agentSdk: agentSdkChats, t3: t3Chats }, chosenBackend)
  /** Keeps `what` up to date while the Chats run on T3; a failure is logged, and made good by the next Chat message. */
  function onT3(what: string, update: () => Promise<void>) {
    void chosenBackend()
      .then((backend) => (backend === 't3' ? update() : undefined))
      .catch((error: unknown) => console.error(`${what} couldn't be updated:`, error))
  }

  const recentWorkspaces = async () => (await store.load()).recentWorkspaces

  function forWindow(windowId: number): DesktopApi {
    openWindows.add(windowId)
    const context = { ...windowContext(shared, windowId), items: () => items(windowId), optionalItems: () => optionalItems(windowId) }
    return {
      app: appApi(context),
      workspace: workspaceApi(context),
      notes: notesApi(context),
      canvases: canvasesApi(context, drawing),
      spreadsheets: spreadsheetsApi(context),
      workItems: { ...workItemsApi(context), sync: syncApi(windowId) },
      links: linksApi(context),
      search: searchApi(context),
      images: imagesApi(context),
      layout: layoutApi(context),
      terminal: terminalApi(context, terminals),
      calendar: calendarApi(context, calendar),
      connections: connectionsApi(connections),
      chat: chatApi(context, chatBackends, agentSdkChats),
      t3: { connect: () => t3Connection().connect() },
      chatProvider: chatProviderApi(t3Providers),
      readAloud: readAloudApi(readAloud),
      ado: adoApi(ado),
    }
  }

  return {
    forWindow,
    recentWorkspaces,
    t3Connection,
    /** The T3 project each Chat runs in. */
    t3Projects,
    /**
     * Resolves once every state change so far (such as a window's last layout save) and the Calendar cache is on disk,
     * and, once the app is quitting, the server it started for the Chat has been told to stop.
     */
    settled: async () => {
      await Promise.all([store.settled(), calendar.settled(), readAloud.settled(), t3Closed])
    },
    /** The file a `pm-file:` URL serves: inside the Workspace its token names, or null to refuse. */
    workspaceFileFor: (url: string) => resolveWorkspaceFileUrl(url, (token) => shared.fileRoots.get(token)),
    /** Call when a window closes, so its Workspace can open elsewhere. */
    windowClosed(windowId: number) {
      syncs.get(windowId)?.engine.close()
      syncs.delete(windowId)
      shared.forgetWindow(windowId)
      terminals.killWindow(windowId)
      chatBackends.closeWindow(windowId)
      calendar.watch(windowId, false)
    },
    /** A window's page reloaded: what it was running is gone with it. */
    windowReloaded(windowId: number) {
      terminals.killWindow(windowId)
      chatBackends.closeWindow(windowId)
    },
    /** Ends every Terminal's process, every Chat's Session and the T3 connection, and closes the Work Items database, when the app quits. */
    closeAllClaudeSessions() {
      terminals.killAll()
      chatBackends.closeAll()
      t3Tools.close()
      t3Providers.close()
      // The turns still running are stopped first: T3 would carry them on by itself, unseen, when it next starts.
      t3Closed = Promise.race([t3Chats.settled(), sleep(T3_STOPS_WITHIN_MS)]).then(() => t3?.close())
      calendar.close()
      // An `az` left running (a login waiting for its code, a request) would outlive the app, and leave its request body in temp.
      quitting = true
      for (const { engine } of syncs.values()) engine.close()
      syncs.clear()
      ado.close()
      toolEndpoint?.close()
      workItemDb?.close()
      // A model download doesn't hold up the quit: it is dropped, and `settled` then waits only for its temporary folder to go.
      void readAloud.cancelDownload().catch(() => {})
    },
    async windowBounds(workspacePath: string): Promise<WindowBounds | null> {
      return (await store.load()).windowBounds[workspacePath] ?? null
    },
    /** Remembers a window's size under the Workspace it holds; a window without one is ignored. */
    async saveWindowBounds(windowId: number, bounds: WindowBounds) {
      const workspace = windows.get(windowId)
      if (!workspace) return
      await store.update((state) => ({ ...state, windowBounds: { ...state.windowBounds, [workspace.path]: bounds } }))
    },
  }
}

export type Backend = ReturnType<typeof createBackend>

/**
 * The per-machine Work Items database (ADO 567), made or brought up to date on
 * startup; the ADO sync and the UI cutover read it next. One that can't be
 * opened (corrupt, or made by a newer app) is logged and left alone rather
 * than stopping the app from starting.
 */
function openWorkItemDbOrNull(file: string, now: () => Date): WorkItemDb | null {
  try {
    return openWorkItemDb(file, { now })
  } catch (error) {
    console.error(`The Work Items database can't be opened: ${error instanceof Error ? error.message : String(error)}`)
    return null
  }
}
