import { randomUUID } from 'node:crypto'
import { setTimeout as sleep } from 'node:timers/promises'
import { z } from 'zod'
import { CHAT_EFFORTS, CHAT_IMAGE_TYPES, CHAT_MODES, type ChatEffort, type ChatEvent, type ChatImage, type ChatMode, type ChatTurnOutcome, type PastSession } from '../shared/api'
import type { ChatBackend, FolderOf } from './chatBackend'
import { checkImages } from './chatImages'
import { withContextChips } from './contextChips'
import { T3DisconnectedError, type T3Client } from './t3/t3Client'
import { chatModels, claudeIn, configSchema, defaultModel, selectionFor, type T3Config, type T3ModelSelection } from './t3/t3Models'
import { T3_DECISIONS, type T3Answer } from './t3/t3Approvals'
import { T3_MODES } from './t3/t3Modes'
import { shellSnapshot, type T3Projects } from './t3/t3Projects'
import type { T3Tools } from './t3/t3Tools'
import type { ThreadWorkspaces } from './t3/threadWorkspaces'
import { createThreadReader, toolOutput, turnItemResultSchema, type T3Attachment, type T3Thread, type T3TurnItem, type ThreadNews } from './t3/t3Thread'

export interface T3ChatOptions {
  /** The live connection to T3, made if need be. One that dropped is never used again. */
  connection(): Promise<Pick<T3Client, 'request'> & Partial<Pick<T3Client, 'origin'>>>
  /** The T3 project each Chat runs in. */
  projects: Pick<T3Projects, 'projectFor' | 'existing'>
  /** The app's tools, which each Chat's thread is given (Work Item 272). */
  tools: Pick<T3Tools, 'toolOverrides' | 'isOwn' | 'show' | 'keep' | 'hide'>
  /** The Workspace each thread belongs to: a Repo checked in two Workspaces has one project, so the project doesn't say. */
  workspaces: Pick<ThreadWorkspaces, 'claim' | 'elsewhere'>
  /** Told what a turn showed of Claude Code's sign-in (Work Item 274): it failed for it, or worked. */
  signIn?: { turnSignedOut(): void; turnWorked(): void }
  /** How long Stop waits for T3 to end the turn before ending it in the Chat. */
  interruptTimeoutMs?: number
}
type Client = Awaited<ReturnType<T3ChatOptions['connection']>>

const REQUEST_TIMEOUT_MS = 30_000
const INTERRUPT_TIMEOUT_MS = 5_000
/** Between tries to follow a thread whose stream ended with the connection still up. */
const RESUBSCRIBE_MS = 1_000
/** How often a message is tried on a new connection when the last one dropped under it. */
const SEND_TRIES = 3
/** How many outputs of a past Session's tools are asked for at once. */
const OUTPUTS_AT_ONCE = 16
const THREAD_TITLE_LENGTH = 200
const SESSION_GONE = 'Its Session had already ended.'
const DIDNT_STOP = "The stop wasn't confirmed, so its Session was ended."
const OTHER_FOLDER = 'This Session is from another folder.'
const OTHER_WORKSPACE = 'This Session is from another Workspace, which shares this Repo with this one. Open it in that Workspace.'
const CONNECTION_LOST = 'The connection was lost before the turn finished.'

const ACTIVE = ['preparing', 'queued', 'starting', 'running', 'waiting']

/** A message sent, until its turn ends. */
interface Turn {
  messageId: string
  /** Kept over tries: T3 carries out a command it has seen before only once. */
  commandId: string
  /** True from when it may have reached T3; until then, Stop only has to keep it from going. */
  sending: boolean
  /** True once T3 has it, so its run is in the thread's next snapshot. */
  sent: boolean
  stopping: boolean
  runId?: string
  interrupted?: boolean
  /** Its images as T3 has them, once stored: a next try sends the same ones. */
  attachments?: unknown[]
  stopTimer?: ReturnType<typeof setTimeout>
}

/** A thread followed on one connection. */
interface Live {
  client: Client
  stop: AbortController
  /** Resolves with the news of the first snapshot, once read. */
  ready: Promise<ThreadNews[]>
}

interface Chat {
  windowId: number
  chatId: string
  /** The Session: a T3 thread, once the Chat has sent something or taken up a past one. */
  threadId?: string
  /** The thread being made. Kept over tries, like a message's `commandId`. */
  making?: { threadId: string; commandId: string }
  reader: ReturnType<typeof createThreadReader>
  live?: Live
  /** The thread's record as T3 last told it. */
  thread?: T3Thread
  turns: Map<string, Turn>
  /** The messages and runs of turns the Chat has said are over while T3 may still work on them, or carry them on by itself once its server is back. */
  cutOff: Set<string>
  mode: ChatMode
  model?: string
  /** The model the window was told the Session is on, when the user hasn't chosen one. */
  toldModel?: string
  /** Null is the model's default; undefined keeps the thread's. */
  effort?: ChatEffort | null
  closed: boolean
}

const threadsSchema = z.object({
  snapshot: z.object({
    threads: z.array(
      z.object({
        id: z.string(),
        projectId: z.string(),
        title: z.string(),
        providerInstanceId: z.string(),
        lineage: z.object({ relationshipToParent: z.string().nullish(), sideChat: z.boolean().optional(), workflowStep: z.boolean().optional() }),
        latestRunId: z.string().nullable(),
        latestRunRequestedAt: z.string().nullish(),
        latestRunCompletedAt: z.string().nullish(),
        updatedAt: z.string(),
        archivedAt: z.string().nullable(),
        deletedAt: z.string().nullable(),
      }),
    ),
  }),
})
const attachmentsSchema = z.object({ attachments: z.array(z.unknown()) })
const assetSchema = z.object({ relativeUrl: z.string() })

/**
 * T3's `ChatBackend` (spec §3): each Chat's Session is a T3 thread in the Chat's project, with Claude.
 * T3 runs the turns and keeps the Sessions; the app sends commands and follows the thread's stream,
 * which `createThreadReader` turns into the same `ChatEvent`s the Agent SDK's Chats report.
 */
export function createT3Chats({ connection, projects, tools, workspaces, signIn, interruptTimeoutMs = INTERRUPT_TIMEOUT_MS }: T3ChatOptions, emit: (windowId: number, chatId: string, event: ChatEvent) => void) {
  const chats = new Map<string, Chat>()
  /** Each Chat's folder, Workspace-relative, when it isn't the Workspace root. */
  const folders = new Map<string, string>()
  /** Stops still on their way to T3 for Chats that closed. */
  const parting = new Set<Promise<unknown>>()
  const key = (windowId: number, chatId: string) => `${windowId}\n${chatId}`

  function chatOf(windowId: number, chatId: string): Chat {
    const k = key(windowId, chatId)
    let chat = chats.get(k)
    if (!chat) chats.set(k, (chat = { windowId, chatId, reader: createThreadReader(tools.isOwn), turns: new Map(), cutOff: new Set(), mode: 'default', closed: false }))
    return chat
  }

  const show = (chat: Chat, event: ChatEvent) => {
    if (!chat.closed) emit(chat.windowId, chat.chatId, event)
  }

  const request = (client: Client, method: string, payload: object = {}) => client.request(method, payload, { signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS) })

  const command = (client: Client, threadId: string, type: string, fields: object = {}, commandId: string = randomUUID()) =>
    request(client, 'orchestration.dispatchCommand', { type, threadId, commandId, ...fields })

  const configOf = async (client: Client): Promise<T3Config> => configSchema.parse(await request(client, 'server.getConfig'))

  function endTurn(chat: Chat, turn: Turn, outcome: ChatTurnOutcome, message?: string) {
    if (chat.turns.get(turn.messageId) !== turn) return // ended already
    clearTimeout(turn.stopTimer)
    chat.turns.delete(turn.messageId)
    show(chat, { type: 'turnEnd', outcome, ...(message ? { message } : {}) })
  }

  /** Ends a turn T3 can't be asked about now, or doesn't answer for; should T3 turn out to be on it still, it is stopped then. */
  function giveUp(chat: Chat, turn: Turn, message: string) {
    chat.cutOff.add(turn.messageId)
    if (turn.runId) chat.cutOff.add(turn.runId)
    endTurn(chat, turn, 'interrupted', message)
  }

  /** Follows the Chat's thread, unless it is followed on the live connection already. */
  async function follow(chat: Chat, threadId: string): Promise<Live> {
    const client = await connection()
    if (chat.live?.client === client) {
      await chat.live.ready
      return chat.live
    }
    chat.live?.stop.abort()
    let gotFirst: (news: ThreadNews[]) => void
    let failed: (error: unknown) => void
    const ready = new Promise<ThreadNews[]>((resolve, reject) => ([gotFirst, failed] = [resolve, reject]))
    ready.catch(() => {}) // whoever waits for it is told
    const live: Live = { client, stop: new AbortController(), ready }
    const again = chat.thread !== undefined
    chat.live = live
    let started = false
    /** One item at a time, in order: a tool's output may have to be fetched before what follows it is shown. */
    let reading: Promise<void> = Promise.resolve()
    const onItem = (item: unknown) => {
      reading = reading
        .then(async () => {
          if (chat.live !== live || chat.closed) return
          const news = chat.reader.read(item)
          if (started) return await tell(chat, live, news)
          started = true
          for (const each of news) if (each.kind === 'thread') chat.thread = each.thread
          // After a drop, what was missed is told; the first time, whoever asked decides.
          if (again) await catchUp(chat, live, news)
          gotFirst(news)
        })
        .catch((error: unknown) => {
          console.error("An item of a Chat's thread couldn't be read:", error)
          if (started) return
          // Nothing to follow it from: whoever asks next starts over.
          if (chat.live === live) chat.live = undefined
          live.stop.abort()
          failed(new Error("What was said in it couldn't be read.", { cause: error }))
        })
    }
    const ended = client.request('orchestration.subscribeThread', { threadId, acceptTextDeltas: true }, { onItem, signal: live.stop.signal })
    void ended.then(
      () => over(new T3DisconnectedError()),
      (error: unknown) => over(error),
    )
    async function over(error: unknown) {
      await reading
      failed(error)
      if (chat.live !== live) return
      chat.live = undefined
      if (started && !chat.closed) await refollow(chat, threadId, client)
    }
    await live.ready
    return live
  }

  /** The stream ended: follows the thread on the next connection. A turn that can't be followed any more ends. */
  async function refollow(chat: Chat, threadId: string, last: Client) {
    try {
      if ((await connection()) === last) await sleep(RESUBSCRIBE_MS)
      if (!chat.closed && chat.threadId === threadId) await follow(chat, threadId)
    } catch (error) {
      // Dropped again under the new snapshot. Without a connection at all, the next message makes one.
      if (error instanceof T3DisconnectedError) return refollow(chat, threadId, last)
      console.error("A Chat's thread couldn't be followed:", error)
      for (const turn of [...chat.turns.values()]) {
        if (!turn.sent) continue
        giveUp(chat, turn, CONNECTION_LOST)
      }
    }
  }

  /** What happened while the connection was gone. A turn that ended in that time, neither finished nor failed, was cut off. */
  async function catchUp(chat: Chat, live: Live, news: ThreadNews[]) {
    const runs = news.flatMap((each) => (each.kind === 'run' ? [each.run] : []))
    for (const turn of chat.turns.values()) {
      turn.interrupted = false // a stop asked for may have gone with the connection
      const run = runs.find((each) => each.userMessageId === turn.messageId)
      if (run && !ACTIVE.includes(run.status) && run.status !== 'completed' && run.status !== 'failed') chat.cutOff.add(run.id)
    }
    await tell(chat, live, news)
    for (const turn of [...chat.turns.values()]) if (turn.sent && !runs.some((run) => run.userMessageId === turn.messageId)) endTurn(chat, turn, 'interrupted', CONNECTION_LOST)
  }

  async function tell(chat: Chat, live: Live, news: ThreadNews[]) {
    for (const each of news) {
      if (each.kind === 'run') onRun(chat, live, each)
      else if (each.kind === 'thread') chat.thread = each.thread
      else {
        const event = await toEvent(chat, live, each)
        if (event) show(chat, event)
      }
    }
  }

  function onRun(chat: Chat, live: Live, { run, failure, denied }: Extract<ThreadNews, { kind: 'run' }>) {
    // T3 carries on a run its server was stopped under. The Chat has said that turn is over and shows no Stop, so it is not left to work on unseen.
    if ([run.id, run.userMessageId, run.restartContinuationOfRunId].some((id) => id !== undefined && chat.cutOff.has(id))) {
      chat.cutOff.add(run.id)
      if (ACTIVE.includes(run.status)) interruptRun(chat, live, run.id)
    }
    const turn = chat.turns.get(run.userMessageId)
    if (!turn) return
    turn.sent = true
    turn.runId = run.id
    if (ACTIVE.includes(run.status)) return stopRun(chat, live, turn)
    const ended = run.status === 'completed' || run.status === 'failed'
    if (!ended || (run.status === 'failed' && (turn.stopping || denied))) return endTurn(chat, turn, 'interrupted')
    if (failure && isSignedOut(failure)) {
      signIn?.turnSignedOut()
      return endTurn(chat, turn, 'needsLogin')
    }
    if (run.status === 'completed') {
      signIn?.turnWorked()
      return endTurn(chat, turn, 'done')
    }
    endTurn(chat, turn, 'failed', failure)
  }

  /** Asks T3 to stop a turn the user stopped, once its run is known. */
  function stopRun(chat: Chat, live: Live, turn: Turn) {
    if (!turn.stopping || !turn.runId || turn.interrupted) return
    turn.interrupted = true
    interruptRun(chat, live, turn.runId)
  }

  function interruptRun(chat: Chat, live: Live, runId: string) {
    if (chat.threadId) void command(live.client, chat.threadId, 'run.interrupt', { runId }).catch((error: unknown) => console.error("A Chat's turn couldn't be stopped:", error))
  }

  /** Answers a tool of the app's own with Allow once, in place of the user. */
  async function allowOwnTool(chat: Chat, client: Client, requestId: string) {
    try {
      await command(client, chat.threadId!, 'runtime-request.respond', { requestId, decision: 'accept' })
    } catch (error) {
      // The connection dropped: the next snapshot asks again.
      chat.reader.answerMissed(requestId)
      if (!(error instanceof T3DisconnectedError)) console.error("One of the app's own tools couldn't be allowed:", error)
    }
  }

  /** Gives T3 the user's answer to a request. One that didn't get there is asked for again: at once, or with the next connection's snapshot when this one dropped. */
  async function answerRequest(chat: Chat, requestId: string, answer: object) {
    const { live, threadId } = chat
    try {
      if (!live || !threadId) throw new T3DisconnectedError()
      await command(live.client, threadId, 'runtime-request.respond', { requestId, ...answer })
    } catch (error) {
      if (error instanceof T3DisconnectedError) return chat.reader.answerMissed(requestId)
      console.error("An answer to a Chat's request wasn't taken:", error)
      for (const news of chat.reader.askAgain(requestId)) if (news.kind === 'event') show(chat, news.event)
    }
  }

  /** News as the Chat is told it, with what T3 left out of the stream fetched. Undefined when it can't be told now. */
  async function toEvent(chat: Chat, { client }: Pick<Live, 'client'>, news: Exclude<ThreadNews, { kind: 'run' | 'thread' }>): Promise<ChatEvent | undefined> {
    if (news.kind === 'event') return news.event
    if (news.kind === 'ownTool') return void allowOwnTool(chat, client, news.requestId)
    if (news.kind === 'prompt') {
      const images = (await Promise.all(news.attachments.map((attachment) => imageOf(client, attachment)))).filter((image) => image !== undefined)
      return { type: 'prompt', text: news.text, ...(images.length > 0 ? { images } : {}) }
    }
    const { item } = news
    try {
      return { type: 'toolResult', id: item.id, output: toolOutput(await inFull(client, chat.threadId!, item)), isError: item.status !== 'completed' }
    } catch (error) {
      if (error instanceof T3DisconnectedError) return void chat.reader.toolEndMissed(item.id)
      console.error("A tool's output couldn't be read:", error)
      return { type: 'toolResult', id: item.id, output: '', isError: item.status !== 'completed' }
    }
  }

  /** The stream leaves out a tool's output, and a file change's diff, for clients to ask for. */
  async function inFull(client: Client, threadId: string, item: T3TurnItem): Promise<T3TurnItem> {
    if (!item.outputOmitted && item.type !== 'file_change') return item
    return turnItemResultSchema.parse(await request(client, 'orchestration.getTurnItem', { threadId, itemId: item.id })).item ?? item
  }

  /** An image of a message, from T3's store; undefined when it isn't there, or isn't one the Chat shows. */
  async function imageOf({ request: ask, origin }: Client, { type, id, mimeType }: T3Attachment): Promise<ChatImage | undefined> {
    const mediaType = CHAT_IMAGE_TYPES.find((each) => each === mimeType)
    if (type !== 'image' || !mediaType || !origin) return undefined
    try {
      const signal = AbortSignal.timeout(REQUEST_TIMEOUT_MS)
      const { relativeUrl } = assetSchema.parse(await ask('assets.createUrl', { resource: { _tag: 'attachment', attachmentId: id } }, { signal }))
      const response = await fetch(new URL(relativeUrl, origin), { redirect: 'error', signal })
      return response.ok ? { mediaType, data: Buffer.from(await response.arrayBuffer()).toString('base64') } : undefined
    } catch (error) {
      console.error("A message's image couldn't be read:", error)
      return undefined
    }
  }

  /** Sets the thread to the Chat's mode, whatever it was left on: T3's own default is `full-access`. */
  async function applyMode(chat: Chat, threadId: string, client: Client) {
    const wanted = T3_MODES[chat.mode]
    if (chat.thread?.runtimeMode !== wanted.runtimeMode) await command(client, threadId, 'thread.runtime-mode.set', { runtimeMode: wanted.runtimeMode })
    if (chat.thread?.interactionMode !== wanted.interactionMode) await command(client, threadId, 'thread.interaction-mode.set', { interactionMode: wanted.interactionMode })
  }

  /** The Chat's Tab shows this thread, known to be of its folder: the app's tools called in it act on this window. */
  async function toolsHere({ windowId, chatId, closed }: Chat, threadId: string, lead: T3Tools['show']) {
    if (!closed) await lead(threadId, { windowId, folder: folders.get(key(windowId, chatId)) ?? '' })
  }

  /** Gets a message to T3, in the Chat's thread, made on the first one. */
  async function deliver(chat: Chat, turn: Turn, folderOf: FolderOf, text: string, images: ChatImage[], title: string) {
    const { root, folder } = await folderOf()
    const projectId = await projects.projectFor(root, folder)
    const client = await connection()
    const over = () => chat.closed || chat.turns.get(turn.messageId) !== turn
    if (over()) return // stopped, or the Chat closed, before it was sent
    const config = await configOf(client)
    const claude = claudeIn(config)
    const model = claude && defaultModel(claude)
    if (!claude?.installed || !model) return endTurn(chat, turn, 'needsLogin')

    const standard: T3ModelSelection = { instanceId: claude.instanceId, model: model.slug }
    if (!chat.threadId) {
      const { threadId, commandId } = (chat.making ??= { threadId: randomUUID(), commandId: randomUUID() })
      const modelSelection = selectionFor(claude, chat, standard) ?? standard
      const thread = { createdBy: 'user', creationSource: 'web', projectId, title, modelSelection, ...T3_MODES[chat.mode], branch: null, worktreePath: null, toolOverrides: tools.toolOverrides }
      await command(client, threadId, 'thread.create', thread, commandId)
      // Bound to this Workspace before anything can call its tools.
      await workspaces.claim(threadId, root)
      if (over()) return
      chat.threadId = threadId
      show(chat, { type: 'session', sessionId: threadId })
    }
    const { threadId } = chat
    const live = await follow(chat, threadId)
    if (chat.thread?.projectId !== projectId) throw new Error(OTHER_FOLDER)
    if (!(await workspaces.claim(threadId, root))) throw new Error(OTHER_WORKSPACE)
    await toolsHere(chat, threadId, tools.keep)
    await applyMode(chat, threadId, live.client)
    const current = chat.thread?.modelSelection ?? standard
    const modelSelection = selectionFor(claude, chat, current)
    if (chat.model === undefined && chat.toldModel !== current.model) show(chat, { type: 'model', model: (chat.toldModel = current.model) })

    const attachments = (turn.attachments ??=
      images.length === 0
        ? []
        : attachmentsSchema.parse(
            await request(live.client, 'assets.persistChatAttachments', {
              threadId,
              messageId: turn.messageId,
              attachments: images.map(({ mediaType, data }, i) => ({
                type: 'image',
                name: `image-${i + 1}.${mediaType.slice('image/'.length)}`,
                mimeType: mediaType,
                sizeBytes: Buffer.byteLength(data, 'base64'),
                dataUrl: `data:${mediaType};base64,${data}`,
              })),
            }),
          ).attachments)
    if (over()) return
    turn.sending = true
    const message = { createdBy: 'user', creationSource: 'web', messageId: turn.messageId, text, attachments, dispatchMode: { type: 'start_immediately' }, ...(modelSelection ? { modelSelection } : {}) }
    await command(live.client, threadId, 'message.dispatch', message, turn.commandId)
    turn.sent = true
  }

  function close(windowId: number, chatId: string) {
    const k = key(windowId, chatId)
    folders.delete(k)
    const chat = chats.get(k)
    if (!chat) return
    chats.delete(k)
    chat.closed = true
    const { live, threadId } = chat
    if (threadId) tools.hide(threadId)
    for (const { stopTimer } of chat.turns.values()) clearTimeout(stopTimer)
    // As on the Agent SDK, a turn doesn't outlive its Chat. The thread is stopped, not a run, since a message just sent has none yet.
    if (threadId && [...chat.turns.values()].some((turn) => turn.sending)) {
      // With the connection gone, on the next one.
      const stop = async (client?: Client) => command(client ?? (await connection()), threadId, 'thread.stop')
      const stopped = stop(live?.client)
        .catch((error: unknown) => (live && error instanceof T3DisconnectedError ? stop() : undefined))
        .catch(() => {})
        .finally(() => parting.delete(stopped))
      parting.add(stopped)
    }
    chat.turns.clear()
    live?.stop.abort()
  }

  const backend: ChatBackend = {
    async send(windowId, chatId, folderOf, text, context = null, images = []) {
      checkImages(images)
      const chat = chatOf(windowId, chatId)
      const turn: Turn = { messageId: randomUUID(), commandId: randomUUID(), sending: false, sent: false, stopping: false }
      chat.turns.set(turn.messageId, turn)
      chat.reader.sending(turn.messageId)
      const whole = withContextChips(text, context)
      const title = text.trim().replace(/\s+/g, ' ').slice(0, THREAD_TITLE_LENGTH) || 'Image'
      for (let tries = 1; ; tries++) {
        try {
          return await deliver(chat, turn, folderOf, whole, images, title)
        } catch (error) {
          // The connection dropped under it: T3 takes the same command again without sending the message twice.
          if (error instanceof T3DisconnectedError && tries < SEND_TRIES) continue
          return endTurn(chat, turn, 'failed', error instanceof Error ? error.message : String(error))
        }
      }
    },

    async interrupt(windowId, chatId) {
      const chat = chatOf(windowId, chatId)
      if (chat.turns.size === 0) return show(chat, { type: 'turnEnd', outcome: 'interrupted', message: SESSION_GONE })
      for (const turn of [...chat.turns.values()]) {
        if (!turn.sending) endTurn(chat, turn, 'interrupted')
        if (!turn.sending || turn.stopping) continue
        turn.stopping = true
        turn.stopTimer = setTimeout(() => {
          giveUp(chat, turn, DIDNT_STOP)
          const { live, threadId } = chat
          if (live && threadId) void request(live.client, 'orchestration.forceStopThread', { threadId, ...(turn.runId ? { runId: turn.runId } : {}) }).catch(() => {})
        }, interruptTimeoutMs)
        if (chat.live) stopRun(chat, chat.live, turn)
      }
    },

    async respond(windowId, chatId, requestId, decision) {
      const chat = chatOf(windowId, chatId)
      const waiting = chat.reader.waiting(requestId)
      if (!waiting) return // already answered, or withdrawn
      const answer = waiting.decisions.find((each): each is T3Answer => each === decision)
      if (!answer) throw new Error('This request doesn’t offer that answer.')
      await answerRequest(chat, requestId, { decision: T3_DECISIONS[answer] })
    },

    async answer(windowId, chatId, requestId, answers) {
      const chat = chatOf(windowId, chatId)
      const waiting = chat.reader.waiting(requestId)
      if (!waiting) return // already answered, or withdrawn
      const { questionIds } = waiting
      if (questionIds.length === 0 || questionIds.some((id) => !answers[id]?.length)) throw new Error('Answer every question.')
      await answerRequest(chat, requestId, { answers: Object.fromEntries(questionIds.map((id) => [id, answers[id]])) })
    },

    // T3 takes a change of mode, model or effort from the next turn on, so each goes with the next message.
    async setMode(windowId, chatId, mode) {
      if (!CHAT_MODES.includes(mode)) throw new Error(`The Chat doesn't offer the ${String(mode)} mode.`)
      chatOf(windowId, chatId).mode = mode
      return mode
    },
    async setModel(windowId, chatId, model) {
      if (typeof model !== 'string' || !model.trim()) throw new Error('Choose a model for the Chat.')
      chatOf(windowId, chatId).model = model
    },
    async setEffort(windowId, chatId, effort) {
      if (effort !== null && !CHAT_EFFORTS.includes(effort)) throw new Error(`The Chat doesn't offer the ${String(effort)} effort level.`)
      chatOf(windowId, chatId).effort = effort
    },

    async models() {
      try {
        const claude = claudeIn(await configOf(await connection()))
        // T3 lists Claude's models even with no `claude` to run them; the Agent SDK lists none then.
        return claude?.installed ? chatModels(claude) : []
      } catch {
        return [] // no T3 to be had; the next message says why
      }
    },
    // Feature 259 lists T3's commands and the Workspace's skills.
    commands: async () => [],

    async sessions(_windowId, _chatId, folderOf): Promise<Omit<PastSession, 'backend'>[]> {
      const { root, folder } = await folderOf()
      const projectId = await projects.existing(root, folder)
      if (projectId === undefined) return []
      const client = await connection()
      const [config, shell] = await Promise.all([configOf(client), shellSnapshot(client)])
      const claude = claudeIn(config)?.instanceId
      const threads = threadsSchema.parse(shell).snapshot.threads.filter(({ lineage, ...thread }) => {
        const listed = lineage.relationshipToParent !== 'subagent' && !lineage.sideChat && !lineage.workflowStep
        return listed && thread.projectId === projectId && thread.providerInstanceId === claude && thread.latestRunId !== null && !thread.archivedAt && !thread.deletedAt
      })
      // Another Workspace that checks this Repo too has its own in the same project.
      const elsewhere = await Promise.all(threads.map((thread) => workspaces.elsewhere(thread.id, root)))
      return threads
        .filter((_, i) => !elsewhere[i])
        .map((thread) => ({ id: thread.id, title: thread.title, lastModified: thread.latestRunCompletedAt ?? thread.latestRunRequestedAt ?? thread.updatedAt }))
        .sort((a, b) => b.lastModified.localeCompare(a.lastModified))
    },

    async resume(windowId, chatId, folderOf, sessionId) {
      for (const other of chats.values()) if (other.threadId === sessionId && (other.windowId !== windowId || other.chatId !== chatId)) return { status: 'inUse' }
      const { mode, model, effort } = chatOf(windowId, chatId)
      const folder = folders.get(key(windowId, chatId))
      /** Starts the Chat over, with what was chosen for it. */
      const afresh = (threadId?: string) => {
        close(windowId, chatId)
        if (folder) folders.set(key(windowId, chatId), folder)
        return Object.assign(chatOf(windowId, chatId), { mode, model, effort, threadId })
      }
      const chat = afresh(sessionId)
      let elsewhere = false
      try {
        const at = await folderOf()
        // Its tools would act on the Workspace it belongs to, so a Chat of another one doesn't take it up.
        elsewhere = await workspaces.elsewhere(sessionId, at.root)
        if (elsewhere) throw new Error(OTHER_WORKSPACE)
        const live = await follow(chat, sessionId)
        elsewhere = chat.thread?.projectId !== (await projects.existing(at.root, at.folder))
        if (elsewhere) throw new Error(OTHER_FOLDER)
        elsewhere = !(await workspaces.claim(sessionId, at.root))
        if (elsewhere) throw new Error(OTHER_WORKSPACE)
        await toolsHere(chat, sessionId, tools.show)
        const news = (await live.ready).filter((each) => each.kind !== 'run' && each.kind !== 'thread')
        const transcript: ChatEvent[] = []
        for (let at = 0; at < news.length; at += OUTPUTS_AT_ONCE) {
          const events = await Promise.all(news.slice(at, at + OUTPUTS_AT_ONCE).map((each) => toEvent(chat, live, each)))
          transcript.push(...events.filter((event) => event !== undefined && event.type !== 'activity'))
        }
        await applyMode(chat, sessionId, live.client)
        if (model === undefined && chat.thread) transcript.push({ type: 'model', model: (chat.toldModel = chat.thread.modelSelection.model) })
        return { status: 'resumed', transcript }
      } catch (error) {
        if (elsewhere) {
          if (!chat.closed) afresh()
          throw error
        }
        // It keeps its Session, which the next message carries on once T3 is there again.
        const message = `The Session couldn't be read: ${error instanceof Error ? error.message : String(error)}`
        return { status: 'resumed', transcript: [{ type: 'turnEnd', outcome: 'failed', message }] }
      }
    },

    setFolder(windowId, chatId, folder) {
      const k = key(windowId, chatId)
      if (chats.get(k)?.threadId && (folders.get(k) ?? '') !== folder) throw new Error('The Chat’s Session is already running in another folder.')
      if (folder === '') folders.delete(k)
      else folders.set(k, folder)
    },
    folderOf: (windowId, chatId) => folders.get(key(windowId, chatId)) ?? '',
    // Never: the next message uses the project's tracked folders as they are then (Work Item 267), so the window shows no Restart.
    needsRestart: async () => false,
    restart: () => {},
    close,
    closeWindow(windowId) {
      for (const k of new Set([...chats.keys(), ...folders.keys()])) if (k.startsWith(`${windowId}\n`)) close(windowId, k.slice(k.indexOf('\n') + 1))
    },
    closeAll() {
      for (const k of new Set([...chats.keys(), ...folders.keys()])) close(Number(k.slice(0, k.indexOf('\n'))), k.slice(k.indexOf('\n') + 1))
    },
  }

  return {
    ...backend,
    /** Resolves once T3 has been told to stop the turns of every Chat closed. */
    settled: async () => void (await Promise.all(parting)),
  }
}

/** Whether a failed turn's message says Claude Code is signed out, in its own words or T3's. */
const isSignedOut = (message: string) => /\/login\b|claude auth login/.test(message)
