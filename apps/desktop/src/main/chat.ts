import {
  createSdkMcpServer,
  getSessionMessages,
  listSessions,
  query,
  tool,
  type CanUseTool,
  type ModelInfo,
  type SessionMessage,
  type PermissionResult,
  type PermissionUpdate,
  type Query,
  type SDKMessage,
  type SDKUserMessage,
} from '@anthropic-ai/claude-agent-sdk'
import { execFile } from 'node:child_process'
import { randomUUID } from 'node:crypto'
import { homedir } from 'node:os'
import { realpath } from 'node:fs/promises'
import {
  CHAT_IMAGE_TYPES,
  CHAT_EFFORTS,
  CHAT_MODES,
  type ApprovalDecision,
  type ChatEffort,
  type ChatCommand,
  type ChatEvent,
  type ChatImage,
  type ChatMode,
  type ChatModel,
  type InstalledCli,
  type PastSession,
  type ResumeResult,
} from '../shared/api'
import { APP_TOOLS, WINDOW_TOOLS_SERVER, WORK_ITEM_TOOLS, type DrawCanvasArgs, type WindowToolCaller, type WindowToolHandlers, type WorkItemToolHandler } from '../shared/appPlugin'
import { WORK_ITEM_TOOL_SPECS } from '../shared/workItemTools'
import type { z } from 'zod'
import { DRAW_CANVAS_DESCRIPTION, drawCanvasInput } from '../plugin/tools/drawCanvas'
import { OPEN_IN_APP_DESCRIPTION, openInAppInput } from '../plugin/tools/openInApp'
import type { AppPluginLaunch } from './appPlugin'
import type { FolderOf } from './chatBackend'
import { checkImages } from './chatImages'
import { findClaude, type ClaudeCommand } from './claudeCommand'
import { reachOf, workspaceEnv, type ClaudeFolder } from './claudeFolder'
import { saveLastingPermissions } from './claudeSettings'
import { isContextChipsText } from './contextChips'

export interface ChatOptions {
  /** The app's environment, which `findClaude` finds `claude` in and builds Claude's environment from. */
  env: NodeJS.ProcessEnv
  /** The Claude Code version the Agent SDK was built against. */
  sdkVersion: string
  /** The app plugin, loaded into every Session with its tools pre-allowed (#46). */
  plugin: AppPluginLaunch
  /** Runs the app's window tools for a window: `open_in_app` (#47) and `draw_canvas` (Work Item 112). */
  windowTools: WindowToolHandlers
  /** Runs a Work Item tool on a Local Repo's Work Items in a window's Workspace (ADO #573). */
  workItemTool?: WorkItemToolHandler
  /** How long Stop waits for Claude Code to confirm an interrupt before ending the Session itself (Work Item 103). */
  interruptTimeoutMs?: number
}

const INTERRUPT_TIMEOUT_MS = 5_000
const SESSION_GONE = 'Its Session had already ended.'
const SESSION_ENDED = "Claude Code didn't answer, so its Session was ended."
const SESSION_WENT_AWAY = 'Claude Code went away before the turn finished.'

interface ChatSession {
  query: Query
  input: MessageQueue
  /** Ids of assistant messages already streamed piece by piece, so their full text isn't shown twice. */
  streamed: Set<string>
  interrupting: boolean
  /** True from a message being sent until its `result`, so a Session that ends mid-turn can end the turn (Work Item 102). */
  inTurn: boolean
  /** Ends the Session if Claude Code hasn't answered an interrupt in time (Work Item 103). */
  interruptTimer?: ReturnType<typeof setTimeout>
  needsLogin: boolean
  /** Tool approvals waiting for the user, by request id. */
  approvals: Map<string, PendingApproval>
  /** Claude Code's id for the Session: the one resumed, or the one it reports when it starts. */
  sessionId?: string
  /** True once the user has chosen the Chat's model, so the model Claude Code starts on isn't reported over it. */
  modelChosen: boolean
  /** The Workspace-relative folder it runs in (`''` for the root), which can't change while it runs. */
  folder: string
  /** Its cwd, absolute: where it was started, even if that folder has gone since. */
  cwd: string
  /** The added folders and deny rules it started with (`reachOf`), which stay until it's restarted (Work Item 137). */
  reach: string
}

/** The answers an approval can offer here; the others are T3's. */
const DECISIONS: readonly ApprovalDecision[] = ['allowOnce', 'alwaysAllow', 'deny']

interface PendingApproval {
  toolName: string
  input: Record<string, unknown>
  /** The Session's cwd: the Workspace root or a Repo. Always allow writes to the settings.local.json the CLI would use from here (the repository root in a git repository). */
  cwd: string
  canAlwaysAllow: boolean
  /** The rules Claude Code suggests for "don't ask again". */
  suggestions: PermissionUpdate[]
  answer(result: PermissionResult): void
}

/**
 * The Agent SDK's `ChatBackend`: the Chats of every window that run on it. Each Chat runs its own Session through the Agent
 * SDK, against the installed `claude` in the Workspace root (#10), and reports
 * Claude's work as plain events for the window to show.
 */
export function createChats(options: ChatOptions, emit: (windowId: number, chatId: string, event: ChatEvent) => void) {
  const sessions = new Map<string, ChatSession>()
  /** Each Chat's chosen permission mode, kept across its Sessions. */
  const modes = new Map<string, ChatMode>()
  /** Each Chat's chosen model, kept across its Sessions. */
  const models = new Map<string, string>()
  /** Each Chat's chosen effort level, kept across its Sessions (Work Item 100). */
  const efforts = new Map<string, ChatEffort>()
  /** The past Session each Chat carries on from its next message: one chosen by `chat.resume`, or its own after it ended. */
  const resumes = new Map<string, string>()
  /** Each Chat's folder, Workspace-relative, when it isn't the Workspace root (Work Item 61). */
  const folders = new Map<string, string>()
  const key = (windowId: number, chatId: string) => `${windowId}\n${chatId}`
  /** The app's tools, which every Chat runs without asking (#46). */
  const preAllowed = new Set(options.plugin.allowedTools)
  const chatKeys = () => new Set([...sessions.keys(), ...modes.keys(), ...models.keys(), ...efforts.keys(), ...resumes.keys(), ...folders.keys()])

  /**
   * Drops a Chat's Session, keeping its id for the Chat to carry on from in its next message
   * (Work Item 108): a Session ended by Stop, or gone away, would otherwise lose the turns said in it.
   */
  function dropSession(k: string, session: ChatSession) {
    sessions.delete(k)
    if (session.sessionId) resumes.set(k, session.sessionId)
  }

  function endSession(k: string) {
    const session = sessions.get(k)
    if (!session) return
    dropSession(k, session)
    clearTimeout(session.interruptTimer)
    session.input.end()
    session.query.close()
  }

  function start(windowId: number, chatId: string, claude: ClaudeCommand, folder: ClaudeFolder): ChatSession {
    const { cwd, addDirs, deny } = folder
    const input = new MessageQueue()
    const send = (event: ChatEvent) => emit(windowId, chatId, event)
    const approvals = new Map<string, PendingApproval>()

    // Claude Code asks before using a tool its rules and mode don't already allow;
    // the Chat shows the ask and waits for Allow once, Always allow or Deny (#10).
    // The app's own tools are allowed here without asking, not through `allowedTools`:
    // the SDK warns that rules there hide those tools from this callback (Work Item 123).
    const canUseTool: CanUseTool = (toolName, toolInput, ask) =>
      new Promise((resolve) => {
        if (preAllowed.has(toolName)) return resolve({ behavior: 'allow', updatedInput: toolInput })
        const requestId = randomUUID()
        const settle = (result: PermissionResult) => {
          if (!approvals.delete(requestId)) return
          ask.signal.removeEventListener('abort', withdraw)
          send({ type: 'permissionSettled', requestId })
          resolve(result)
        }
        const withdraw = () => settle({ behavior: 'deny', message: 'The turn was stopped.' })
        const canAlwaysAllow = ask.suppressAlwaysAllowRule !== true
        approvals.set(requestId, { toolName, input: toolInput, cwd, canAlwaysAllow, suggestions: ask.suggestions ?? [], answer: settle })
        ask.signal.addEventListener('abort', withdraw)
        send({
          type: 'permissionRequest',
          requestId,
          toolName,
          input: toolInput,
          ...(ask.title ? { title: ask.title } : {}),
          ...(ask.description ? { description: ask.description } : {}),
          canAlwaysAllow,
        })
      })

    const resume = resumes.get(key(windowId, chatId))
    const model = models.get(key(windowId, chatId))
    const effort = efforts.get(key(windowId, chatId))
    const session: ChatSession = {
      input,
      streamed: new Set(),
      interrupting: false,
      inTurn: false,
      needsLogin: false,
      approvals,
      sessionId: resume,
      modelChosen: model !== undefined,
      folder: folders.get(key(windowId, chatId)) ?? '',
      cwd,
      reach: reachOf(folder),
      query: query({
        prompt: input,
        options: {
          pathToClaudeCodeExecutable: claude.path,
          cwd,
          // In a Repo, the home repo, for its .claude/skills and agents (Work Item 63, ADR 0004).
          ...(addDirs.length > 0 ? { additionalDirectories: addDirs } : {}),
          // The unchecked Repo candidates, for this Session only: no settings file is written (Work Item 137, ADR 0004).
          ...(deny.length > 0 ? { disallowedTools: deny } : {}),
          // Built by findClaude without ANTHROPIC_API_KEY: both panels bill the subscription login (#10).
          env: { ...sdkEnv(claude.env), ...options.plugin.env, ...workspaceEnv(folder) },
          // Behave like Claude Code: its own prompt, and every settings file, CLAUDE.md, skill, hook and plugin.
          systemPrompt: { type: 'preset', preset: 'claude_code' },
          settingSources: ['user', 'project', 'local'],
          plugins: [{ type: 'local', path: options.plugin.dir }],
          // `open_in_app` and `draw_canvas` run here in the app, for this Chat's window (#47, Work Item 112).
          mcpServers: { [WINDOW_TOOLS_SERVER]: windowToolsServer(windowId, { folder: folder.folder }) },
          permissionMode: modes.get(key(windowId, chatId)) ?? 'default',
          ...(model ? { model } : {}),
          ...(effort ? { effort } : {}),
          canUseTool,
          includePartialMessages: true,
          ...(resume ? { resume } : {}),
        },
      }),
    }
    sessions.set(key(windowId, chatId), session)
    void pump(windowId, chatId, session)
    return session
  }

  /**
   * An in-process MCP server serving the window tools (`open_in_app`, `draw_canvas`) and the
   * Work Item tools to one Session; each Session needs its own instance.
   */
  function windowToolsServer(windowId: number, caller: WindowToolCaller) {
    const { windowTools, workItemTool } = options
    return createSdkMcpServer({
      name: WINDOW_TOOLS_SERVER,
      tools: [
        ...(workItemTool
          ? WORK_ITEM_TOOLS.map((name) => {
              const { description, input } = WORK_ITEM_TOOL_SPECS[name]
              return tool(name, description, input as z.ZodRawShape, (args: unknown) => toolReply(() => workItemTool(windowId, name, args, caller)))
            })
          : []),
        tool(APP_TOOLS.openInApp, OPEN_IN_APP_DESCRIPTION, openInAppInput, (args) => toolReply(() => windowTools[APP_TOOLS.openInApp](windowId, args, caller))),
        tool(APP_TOOLS.drawCanvas, DRAW_CANVAS_DESCRIPTION, drawCanvasInput, (args) =>
          toolReply(() => windowTools[APP_TOOLS.drawCanvas](windowId, args as DrawCanvasArgs, caller)),
        ),
      ],
    })
  }

  /** The Chat's running Session, started if it has none; null when `claude` can't be found. */
  async function ensureSession(windowId: number, chatId: string, folderOf: FolderOf): Promise<ChatSession | null> {
    const existing = sessions.get(key(windowId, chatId))
    if (existing) return existing
    const folder = await folderOf()
    const claude = await findClaude(options.env)
    if (!claude) return null
    // Another call may have started it while claude was being found.
    return sessions.get(key(windowId, chatId)) ?? start(windowId, chatId, claude, folder)
  }

  /** The Chat's cwd: its running Session's, else where its next one would start. */
  async function cwdOf(windowId: number, chatId: string, folderOf: FolderOf): Promise<string> {
    return sessions.get(key(windowId, chatId))?.cwd ?? (await folderOf()).cwd
  }

  async function pump(windowId: number, chatId: string, session: ChatSession) {
    const send = (event: ChatEvent) => emit(windowId, chatId, event)
    try {
      for await (const message of session.query) {
        for (const event of toEvents(message, session)) send(event)
      }
    } catch (error) {
      if (sessions.get(key(windowId, chatId)) !== session) return // closed on purpose
      dropSession(key(windowId, chatId), session)
      send({ type: 'turnEnd', outcome: 'failed', message: error instanceof Error ? error.message : String(error) })
      return
    }
    if (sessions.get(key(windowId, chatId)) !== session) return // closed on purpose
    dropSession(key(windowId, chatId), session)
    // The Session ended quietly, without a result: the turn ends here, not with the Chat pulsing forever (Work Item 102).
    if (session.inTurn) send({ type: 'turnEnd', outcome: 'failed', message: SESSION_WENT_AWAY })
  }

  return {
    async cli(): Promise<InstalledCli> {
      const claude = await findClaude(options.env)
      if (!claude) return { status: 'missing' }
      const version = await cliVersion(claude)
      if (!version) return { status: 'missing' }
      return { status: 'found', version, sdkVersion: options.sdkVersion, outdated: compareVersions(version, options.sdkVersion) < 0 }
    },

    /** `context`: the Context chips' text block, sent after the user's text (#45). */
    async send(windowId: number, chatId: string, folder: FolderOf, text: string, context: string | null = null, images: ChatImage[] = []) {
      checkImages(images)
      const session = await ensureSession(windowId, chatId, folder)
      if (!session) {
        emit(windowId, chatId, { type: 'turnEnd', outcome: 'needsLogin' })
        return
      }
      session.interrupting = false
      clearTimeout(session.interruptTimer)
      session.needsLogin = false
      session.inTurn = true
      session.input.push({
        type: 'user',
        parent_tool_use_id: null,
        // Images first, as the Claude API advises; an empty text block would be refused.
        message: {
          role: 'user',
          content: [
            ...images.map((image) => ({ type: 'image' as const, source: { type: 'base64' as const, media_type: image.mediaType, data: image.data } })),
            ...(text ? [{ type: 'text' as const, text }] : []),
            ...(context ? [{ type: 'text' as const, text: context }] : []),
          ],
        },
      })
    },

    async respond(windowId: number, chatId: string, requestId: string, decision: ApprovalDecision) {
      const approval = sessions.get(key(windowId, chatId))?.approvals.get(requestId)
      if (!approval) return // already answered, or withdrawn
      if (!DECISIONS.includes(decision)) throw new Error('This request doesn’t offer that answer.')
      if (decision === 'deny') {
        approval.answer({ behavior: 'deny', message: 'The user denied permission to use this tool.', decisionClassification: 'user_reject' })
        return
      }
      if (decision === 'allowOnce' || !approval.canAlwaysAllow) {
        approval.answer({ behavior: 'allow', updatedInput: approval.input, decisionClassification: 'user_temporary' })
        return
      }
      // Always allow: the app saves the rules Claude Code suggested to the settings files
      // they name, as the CLI would, and tells the running Session for this Session only.
      const suggestions = approval.suggestions.length > 0 ? approval.suggestions : [ruleFor(approval.toolName)]
      let failure: unknown
      try {
        await saveLastingPermissions(approval.cwd, suggestions, options.env)
      } catch (error) {
        failure = error
      }
      approval.answer({
        behavior: 'allow',
        updatedInput: approval.input,
        updatedPermissions: suggestions.map((update) => ({ ...update, destination: 'session' })),
        decisionClassification: 'user_permanent',
      })
      if (failure) throw failure
    },

    // Claude's questions come as an approval of its AskUserQuestion tool here.
    answer: async () => {},

    async models(windowId: number, chatId: string, folder: FolderOf): Promise<ChatModel[]> {
      const session = await ensureSession(windowId, chatId, folder)
      if (!session) return []
      try {
        return toChatModels(await session.query.supportedModels())
      } catch {
        return [] // claude ended before saying; the next message shows why
      }
    },

    /**
     * Claude Code's models for the Chat defaults in Settings (Work Item 239), from a Claude Code started
     * for this alone in the home folder and closed once it answers: no Chat, Session or Workspace needed.
     */
    async defaultModels(): Promise<ChatModel[]> {
      const claude = await findClaude(options.env)
      if (!claude) return []
      const input = new MessageQueue()
      const asked = query({
        prompt: input,
        options: { pathToClaudeCodeExecutable: claude.path, cwd: homedir(), env: sdkEnv(claude.env), settingSources: ['user'] },
      })
      try {
        return toChatModels(await asked.supportedModels())
      } catch {
        return [] // claude couldn't start or ended before saying
      } finally {
        input.end()
        asked.close()
      }
    },

    async setModel(windowId: number, chatId: string, model: string): Promise<void> {
      if (typeof model !== 'string' || !model.trim()) throw new Error('Choose a model for the Chat.')
      models.set(key(windowId, chatId), model)
      const session = sessions.get(key(windowId, chatId))
      if (!session) return
      session.modelChosen = true
      await session.query.setModel(model)
    },

    /** The Chat's effort level from its next message on (Work Item 100); null goes back to Claude Code's default. */
    async setEffort(windowId: number, chatId: string, effort: ChatEffort | null): Promise<void> {
      if (effort !== null && !CHAT_EFFORTS.includes(effort)) throw new Error(`The Chat doesn't offer the ${String(effort)} effort level.`)
      const k = key(windowId, chatId)
      if (effort === null) efforts.delete(k)
      else efforts.set(k, effort)
      const session = sessions.get(k)
      if (!session) return
      await session.query.applyFlagSettings({ effortLevel: effort })
    },

    async commands(windowId: number, chatId: string, folder: FolderOf): Promise<ChatCommand[]> {
      const session = await ensureSession(windowId, chatId, folder)
      if (!session) return []
      try {
        const commands = await session.query.supportedCommands()
        return commands.map(({ name, description, argumentHint }) => ({ name, description, argumentHint }))
      } catch {
        return [] // claude ended before saying; the next message shows why
      }
    },

    /**
     * This Workspace's past Chat Sessions. listSessions() can't tell a Chat's Sessions
     * from a Terminal's, but it can leave out those the Agent SDK started; the
     * Chat's own are the rest. A Session belongs to one panel (#10), so a
     * Terminal's isn't offered here.
     */
    async sessions(windowId: number, chatId: string, folderOf: FolderOf): Promise<Omit<PastSession, 'backend'>[]> {
      const cwd = await cwdOf(windowId, chatId, folderOf)
      // A running Session's folder may have gone since it started.
      const dir = await realpath(cwd).catch(() => cwd)
      const [all, interactive] = await Promise.all([
        listSessions({ dir, includeWorktrees: false }),
        listSessions({ dir, includeWorktrees: false, includeProgrammatic: false }),
      ])
      const terminalIds = new Set(interactive.map((s) => s.sessionId))
      return all
        .filter((s) => !terminalIds.has(s.sessionId))
        .sort((a, b) => b.lastModified - a.lastModified)
        .map((s) => ({ id: s.sessionId, title: s.firstPrompt || s.summary, lastModified: new Date(s.lastModified).toISOString() }))
    },

    async resume(windowId: number, chatId: string, folderOf: FolderOf, sessionId: string): Promise<ResumeResult> {
      const k = key(windowId, chatId)
      for (const other of chatKeys()) {
        if (other !== k && (sessions.get(other)?.sessionId === sessionId || resumes.get(other) === sessionId)) return { status: 'inUse' }
      }
      const messages = await getSessionMessages(sessionId, { dir: await realpath(await cwdOf(windowId, chatId, folderOf)) })
      endSession(k)
      resumes.set(k, sessionId)
      return { status: 'resumed', transcript: messages.flatMap(historyEvents) }
    },

    /**
     * Sets the Workspace-relative folder the Chat's Sessions run in (`''` for the
     * Workspace root), kept across its Sessions. A running Session stays where it started.
     */
    setFolder(windowId: number, chatId: string, folder: string) {
      const k = key(windowId, chatId)
      const running = sessions.get(k)
      if (running && running.folder !== folder) throw new Error('The Chat’s Session is already running in another folder.')
      if (folder === '') folders.delete(k)
      else folders.set(k, folder)
    },

    /**
     * Whether the Chat's running Session was started with another reach than the
     * checked Repos give now (Work Item 137): it keeps its rules until it's restarted.
     */
    async needsRestart(windowId: number, chatId: string, folderOf: FolderOf): Promise<boolean> {
      const session = sessions.get(key(windowId, chatId))
      if (!session) return false
      const now = await folderOf().catch(() => null)
      return now !== null && sessions.get(key(windowId, chatId)) === session && reachOf(now) !== session.reach
    },

    /** Ends the Chat's Session but keeps its place: the next message carries it on, started afresh with the reach of now. */
    restart(windowId: number, chatId: string) {
      endSession(key(windowId, chatId))
    },

    /** The Chat's folder, Workspace-relative: `''` for the Workspace root. A running Session's is the one it started in. */
    folderOf(windowId: number, chatId: string): string {
      return sessions.get(key(windowId, chatId))?.folder ?? folders.get(key(windowId, chatId)) ?? ''
    },

    async setMode(windowId: number, chatId: string, mode: ChatMode): Promise<ChatMode> {
      if (!CHAT_MODES.includes(mode)) throw new Error(`The Chat doesn't offer the ${String(mode)} mode.`)
      modes.set(key(windowId, chatId), mode)
      const session = sessions.get(key(windowId, chatId))
      if (!session) return mode
      // Claude Code answers with the mode now in effect, which isn't always the one asked for.
      const now = (await session.query.setPermissionMode(mode))?.mode
      return now && isChatMode(now) ? now : mode
    },

    /**
     * Stops the turn in progress, and always ends it in the Chat (Work Item 103): at once
     * when the Session is already gone, and by ending the Session when Claude Code
     * doesn't confirm the interrupt in time. The Chat shows the turn as stopped either way.
     */
    async interrupt(windowId: number, chatId: string) {
      const k = key(windowId, chatId)
      const session = sessions.get(k)
      if (!session) {
        emit(windowId, chatId, { type: 'turnEnd', outcome: 'interrupted', message: SESSION_GONE })
        return
      }
      if (session.interrupting) return // already stopping; the timer is running
      session.interrupting = true
      const giveUp = (message: string) => {
        if (sessions.get(k) !== session) return // the turn ended, or the Chat closed, first
        endSession(k)
        emit(windowId, chatId, { type: 'turnEnd', outcome: 'interrupted', message })
      }
      session.interruptTimer = setTimeout(() => giveUp(SESSION_ENDED), options.interruptTimeoutMs ?? INTERRUPT_TIMEOUT_MS)
      try {
        await session.query.interrupt()
      } catch {
        // The process is gone or isn't listening: nothing to wait for.
        clearTimeout(session.interruptTimer)
        giveUp(SESSION_GONE)
      }
    },

    /** Ends a Chat: its Session, and what was chosen for it. */
    close(windowId: number, chatId: string) {
      endSession(key(windowId, chatId))
      modes.delete(key(windowId, chatId))
      models.delete(key(windowId, chatId))
      efforts.delete(key(windowId, chatId))
      resumes.delete(key(windowId, chatId))
      folders.delete(key(windowId, chatId))
    },

    /** Ends every Chat in a window, when it closes or reloads. */
    closeWindow(windowId: number) {
      for (const k of chatKeys()) {
        if (k.startsWith(`${windowId}\n`)) this.close(windowId, k.slice(k.indexOf('\n') + 1))
      }
    },

    /** Ends every Chat, when the app quits. */
    closeAll() {
      for (const k of chatKeys()) {
        const at = k.indexOf('\n')
        this.close(Number(k.slice(0, at)), k.slice(at + 1))
      }
    },
  }
}

/**
 * Claude's environment for a Chat. An entrypoint inherited from wherever the app
 * was started (say, VS Code's terminal) is dropped, so the Agent SDK marks the
 * Session as its own; that mark is how the Chat tells its past Sessions from a
 * Terminal's.
 */
/** Claude Code's model list as the Chat shows it: effort levels only for a model that takes them. */
function toChatModels(list: ModelInfo[]): ChatModel[] {
  return list.map(({ value, displayName, description, resolvedModel, supportsEffort, supportedEffortLevels }) => ({
    value,
    displayName,
    description,
    ...(resolvedModel ? { resolvedModel } : {}),
    ...(supportsEffort && supportedEffortLevels?.length ? { effortLevels: supportedEffortLevels } : {}),
  }))
}

function sdkEnv(env: Record<string, string>): Record<string, string> {
  const { CLAUDE_CODE_ENTRYPOINT: _, ...rest } = env
  return rest
}

function isChatMode(mode: string): mode is ChatMode {
  return (CHAT_MODES as readonly string[]).includes(mode)
}

/** The rule for "always allow this tool", when Claude Code suggests none. */
function ruleFor(toolName: string): PermissionUpdate {
  return { type: 'addRules', rules: [{ toolName }], behavior: 'allow', destination: 'localSettings' }
}

/** Turns one SDK message into the events the Chat shows. Messages from subagents are left out. */
function toEvents(message: SDKMessage, session: ChatSession): ChatEvent[] {
  switch (message.type) {
    case 'system': {
      const events: ChatEvent[] = []
      if (message.subtype === 'init') {
        session.sessionId = message.session_id
        events.push({ type: 'session', sessionId: message.session_id })
        if (!session.modelChosen && message.model) events.push({ type: 'model', model: message.model })
      }
      // Claude can change the mode itself, as when it leaves plan mode with an approved plan.
      if ((message.subtype === 'init' || message.subtype === 'status') && message.permissionMode && isChatMode(message.permissionMode)) {
        events.push({ type: 'mode', mode: message.permissionMode })
      }
      return events
    }
    case 'stream_event': {
      if (message.parent_tool_use_id) return []
      const event = message.event
      if (event.type === 'message_start') session.streamed.add(event.message.id)
      if (event.type === 'content_block_delta' && event.delta.type === 'text_delta') return [{ type: 'text', text: event.delta.text }]
      // What Claude is doing, for the status line (Work Item 102): a block starting says what kind of
      // work this is; the message ending means it is back to waiting on the API, until a tool runs.
      if (event.type === 'content_block_start') {
        const block = event.content_block
        if (block.type === 'thinking' || block.type === 'redacted_thinking') return [{ type: 'activity', activity: { kind: 'thinking' } }]
        if (block.type === 'text') return [{ type: 'activity', activity: { kind: 'writing' } }]
      }
      if (event.type === 'message_stop') return [{ type: 'activity', activity: { kind: 'api' } }]
      return []
    }
    case 'assistant': {
      if (message.parent_tool_use_id) return []
      if (message.error === 'authentication_failed') session.needsLogin = true
      const streamed = session.streamed.has(message.message.id)
      return message.message.content.flatMap((block): ChatEvent[] => {
        if (block.type === 'text' && !streamed) return [{ type: 'text', text: block.text }]
        if (block.type === 'tool_use') {
          return [
            { type: 'toolUse', id: block.id, name: block.name, input: (block.input ?? {}) as Record<string, unknown> },
            { type: 'activity', activity: { kind: 'tool', tool: block.name } },
          ]
        }
        return []
      })
    }
    case 'user': {
      if (message.parent_tool_use_id) return []
      const content = message.message.content
      if (typeof content === 'string') return []
      const original = writeOriginal(message.tool_use_result)
      const results = content.flatMap((block): ChatEvent[] =>
        block.type === 'tool_result'
          ? [
              {
                type: 'toolResult',
                id: block.tool_use_id,
                output: resultText(block.content),
                isError: block.is_error === true,
                ...(original !== undefined ? { original } : {}),
              },
            ]
          : [],
      )
      // With the tool's result in, Claude is waiting on the API again (Work Item 102).
      return results.length > 0 ? [...results, { type: 'activity', activity: { kind: 'api' } }] : results
    }
    case 'result': {
      const text = 'result' in message ? message.result : message.errors?.join('\n')
      if (message.is_error && /\/login\b/.test(text ?? '')) session.needsLogin = true
      const outcome = session.needsLogin
        ? 'needsLogin'
        : session.interrupting
          ? 'interrupted'
          : message.is_error
            ? 'failed'
            : 'done'
      session.interrupting = false
      session.inTurn = false
      clearTimeout(session.interruptTimer)
      return [{ type: 'turnEnd', outcome, ...(outcome === 'failed' && text ? { message: text } : {}) }]
    }
    default:
      return []
  }
}

/** One message of a past Session's transcript, as the events that would have shown it. */
function historyEvents(entry: SessionMessage): ChatEvent[] {
  if (entry.parent_tool_use_id) return []
  const message = entry.message as { content?: unknown } | null
  const content = message?.content
  if (entry.type === 'user') {
    if (typeof content === 'string') return [{ type: 'prompt', text: content }]
    if (!Array.isArray(content)) return []
    const blocks = content as {
      type?: string
      text?: string
      tool_use_id?: string
      content?: unknown
      is_error?: boolean
      source?: { type?: string; media_type?: string; data?: string }
    }[]
    const results = blocks
      .filter((block) => block.type === 'tool_result')
      .map((block): ChatEvent => ({ type: 'toolResult', id: block.tool_use_id ?? '', output: resultText(block.content), isError: block.is_error === true }))
    const text = blocks
      .filter((block) => block.type === 'text' && !isContextChipsText(block.text ?? ''))
      .map((block) => block.text ?? '')
      .join('')
    const images = blocks.flatMap((block): ChatImage[] => {
      const source = block.source
      if (block.type !== 'image' || source?.type !== 'base64' || typeof source.data !== 'string') return []
      const mediaType = CHAT_IMAGE_TYPES.find((type) => type === source.media_type)
      return mediaType ? [{ mediaType, data: source.data }] : []
    })
    if (!text && images.length === 0) return results
    return [{ type: 'prompt', text, ...(images.length > 0 ? { images } : {}) }, ...results]
  }
  if (entry.type === 'assistant' && Array.isArray(content)) {
    return (content as { type?: string; text?: string; id?: string; name?: string; input?: unknown }[]).flatMap((block): ChatEvent[] => {
      if (block.type === 'text' && block.text) return [{ type: 'text', text: block.text }]
      if (block.type === 'tool_use') return [{ type: 'toolUse', id: block.id ?? '', name: block.name ?? '', input: (block.input ?? {}) as Record<string, unknown> }]
      return []
    })
  }
  return []
}

/**
 * A Write's text from before, from Claude Code's structured result for it
 * (FileWriteOutput): null for a new file, undefined when it isn't a Write's
 * result or the old text wasn't kept.
 */
function writeOriginal(result: unknown): string | null | undefined {
  if (typeof result !== 'object' || result === null) return undefined
  const { type, originalFile } = result as { type?: unknown; originalFile?: unknown }
  if (type === 'create') return null
  if (type === 'update' && typeof originalFile === 'string') return originalFile
  return undefined
}

function resultText(content: unknown): string {
  if (typeof content === 'string') return content
  if (!Array.isArray(content)) return ''
  return content
    .map((block: { type?: string; text?: string }) => (block.type === 'text' ? (block.text ?? '') : `[${block.type}]`))
    .join('\n')
}

/** The version `claude --version` reports, e.g. `2.1.337`; null if it won't run. */
function cliVersion(claude: ClaudeCommand): Promise<string | null> {
  return new Promise((resolve) => {
    execFile(claude.path, ['--version'], { env: claude.env, timeout: 10_000 }, (error, stdout) => {
      resolve(error ? null : (/\d+\.\d+\.\d+/.exec(stdout)?.[0] ?? null))
    })
  })
}

/** Compares dotted version numbers: negative when `a` is older than `b`. */
export function compareVersions(a: string, b: string): number {
  const pa = a.split('.').map(Number)
  const pb = b.split('.').map(Number)
  for (let i = 0; i < Math.max(pa.length, pb.length); i++) {
    const diff = (pa[i] ?? 0) - (pb[i] ?? 0)
    if (diff !== 0) return diff
  }
  return 0
}

/** The messages a Session reads: an async iterable the Chat keeps pushing to until it closes. */
class MessageQueue implements AsyncIterable<SDKUserMessage> {
  private items: SDKUserMessage[] = []
  private waiting: ((result: IteratorResult<SDKUserMessage>) => void) | null = null
  private ended = false

  push(message: SDKUserMessage) {
    if (this.waiting) {
      this.waiting({ value: message, done: false })
      this.waiting = null
    } else this.items.push(message)
  }

  end() {
    this.ended = true
    this.waiting?.({ value: undefined, done: true })
    this.waiting = null
  }

  [Symbol.asyncIterator](): AsyncIterator<SDKUserMessage> {
    return {
      next: () => {
        const item = this.items.shift()
        if (item) return Promise.resolve({ value: item, done: false })
        if (this.ended) return Promise.resolve({ value: undefined, done: true })
        return new Promise((resolve) => (this.waiting = resolve))
      },
    }
  }
}

/** An app tool's result as MCP content: its JSON, or its error's message for Claude. */
async function toolReply(run: () => Promise<unknown>) {
  try {
    return { content: [{ type: 'text' as const, text: JSON.stringify(await run()) }] }
  } catch (error) {
    return { isError: true, content: [{ type: 'text' as const, text: error instanceof Error ? error.message : String(error) }] }
  }
}
