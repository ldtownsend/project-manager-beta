import { useSyncExternalStore } from 'react'
import { DEFAULT_APP_SETTINGS, DEFAULT_CHAT_BACKEND, DEFAULT_CHAT_DEFAULTS, type ApprovalDecision, type ChatActivity, type ChatAnswers, type ChatBackendId, type ChatCommand, type ChatEffort, type ChatEvent, type ChatImage, type ChatMode, type ChatModel, type ChatTurnOutcome, type ContextChip, type PastSession, type ResumeResult } from '../../../shared/api'

/** One thing shown in a Chat's transcript. */
export type ChatEntry =
  | { kind: 'user'; text: string; images?: ChatImage[] }
  /** `plan`: a plan Claude proposes, rather than a reply; `whole` once nothing more is coming to it, so the next plan is another. */
  | { kind: 'reply'; text: string; plan?: boolean; whole?: boolean }
  | {
      kind: 'tool'
      id: string
      name: string
      input: Record<string, unknown>
      output?: string
      isError?: boolean
      /** A Write's file text from before it (null: it made the file), when known. */
      original?: string | null
      /** When the call showed and when its output came, for its clock (Work Item 102); unknown in a resumed Session. */
      startedAt?: number
      endedAt?: number
    }
  | { kind: 'turnEnd'; outcome: Exclude<ChatTurnOutcome, 'done'>; message?: string }

/** Claude asking to use a tool, waiting for one of the answers it offers. */
export type Approval = Omit<Extract<ChatEvent, { type: 'permissionRequest' }>, 'type'>
/** Claude asking the user something, waiting for the answers. */
export type QuestionRequest = Omit<Extract<ChatEvent, { type: 'questionRequest' }>, 'type'>

export interface ChatState {
  entries: ChatEntry[]
  /** True from sending a message until its turn ends. */
  running: boolean
  /** True from Stop or Escape until the turn ends (Work Item 103). */
  stopping: boolean
  /** What Claude is doing now, while running (Work Item 102). */
  activity?: ChatActivity
  /** When the running turn's message was sent, for the status line's clock. */
  turnStartedAt?: number
  approvals: Approval[]
  questions: QuestionRequest[]
  mode: ChatMode
  /** The model chosen, or the one the Session started on; unknown until either happens. */
  model?: string
  /** The effort level chosen for the Chat; Claude Code's default when unset (Work Item 100). */
  effort?: ChatEffort
  /** Claude Code's id for the Session, once known. */
  sessionId?: string
  /** What the Chat is on, once the window knows: from its Session, or asked for by its tab (`loadChatBackend`). */
  backend?: ChatBackendId
}

const EMPTY: ChatState = { entries: [], running: false, stopping: false, approvals: [], questions: [], mode: 'default' }

// Transcripts live here rather than in the Chat's component, so a tab keeps its
// transcript however dockview re-renders or moves it.
const chats = new Map<string, ChatState>()
const listeners = new Map<string, Set<() => void>>()
const commands = new Map<string, Promise<ChatCommand[]>>()
const models = new Map<string, Promise<ChatModel[]>>()
/** The cwd each Chat has told the main process, when it isn't the Workspace root (Work Item 61). */
const cwds = new Map<string, string>()
/** Each Chat's start, once per Chat this window shows: settled once a new Chat has taken the Chat defaults (Work Item 239). */
const starts = new Map<string, Promise<void>>()
let listening = false

function update(chatId: string, change: (state: ChatState) => ChatState) {
  chats.set(chatId, change(chats.get(chatId) ?? EMPTY))
  for (const listener of listeners.get(chatId) ?? []) listener()
}

/** Folds one event from the main process into a transcript. `at` stamps tool calls; undefined for a resumed transcript, whose times aren't known. */
export function applyEvent(state: ChatState, event: ChatEvent, at: number | undefined = Date.now()): ChatState {
  const entries = [...state.entries]
  const last = entries.at(-1)
  switch (event.type) {
    case 'prompt':
      return { ...state, entries: [...entries, { kind: 'user', text: event.text, ...(event.images ? { images: event.images } : {}) }] }
    case 'text':
      if (last?.kind === 'reply' && !last.whole && !last.plan === !event.plan) entries[entries.length - 1] = { ...last, text: last.text + event.text }
      else entries.push({ kind: 'reply', text: event.text, ...(event.plan ? { plan: true } : {}) })
      return { ...state, entries }
    case 'toolUse':
      entries.push({ kind: 'tool', id: event.id, name: event.name, input: event.input, ...(at !== undefined ? { startedAt: at } : {}) })
      return { ...state, entries }
    case 'toolResult':
      return {
        ...state,
        entries: entries.map((entry) =>
          entry.kind === 'tool' && entry.id === event.id
            ? { ...entry, output: event.output, isError: event.isError, ...('original' in event ? { original: event.original } : {}), ...(at !== undefined ? { endedAt: at } : {}) }
            : entry,
        ),
      }
    case 'turnEnd':
      if (event.outcome !== 'done') entries.push({ kind: 'turnEnd', outcome: event.outcome, message: event.message })
      return { ...state, entries, running: false, stopping: false, activity: undefined, turnStartedAt: undefined, approvals: [], questions: [] }
    case 'activity':
      // A reply that is whole goes back to waiting for the API.
      return { ...(event.activity.kind === 'api' ? withPlanWhole(state) : state), activity: event.activity }
    case 'permissionRequest': {
      const { type: _, ...approval } = event
      return { ...state, approvals: [...state.approvals, approval] }
    }
    case 'questionRequest':
      return { ...state, questions: [...state.questions, { requestId: event.requestId, questions: event.questions }] }
    case 'permissionSettled':
      return {
        ...state,
        approvals: state.approvals.filter((a) => a.requestId !== event.requestId),
        questions: state.questions.filter((q) => q.requestId !== event.requestId),
      }
    case 'session':
      return { ...state, sessionId: event.sessionId, backend: event.backend ?? state.backend }
    case 'mode':
      return { ...state, mode: event.mode }
    case 'model':
      return { ...state, model: event.model }
  }
}

/** Ends the plan being written, if the last entry is one. */
function withPlanWhole(state: ChatState): ChatState {
  const last = state.entries.at(-1)
  return last?.kind === 'reply' && last.plan && !last.whole ? { ...state, entries: [...state.entries.slice(0, -1), { ...last, whole: true }] } : state
}

function listen() {
  if (listening) return
  listening = true
  window.desktop.on('chat.event', ({ chatId, event }) => update(chatId, (state) => applyEvent(state, event)))
}

function fail(chatId: string, error: unknown) {
  const message = error instanceof Error ? error.message : String(error)
  update(chatId, (state) => applyEvent(state, { type: 'turnEnd', outcome: 'failed', message }))
}

/**
 * Tells the main process which folder the Chat runs claude in: a Repo, or `''`
 * for the Workspace root (Work Item 61). Only a change is sent, so the Chat calls
 * it as it renders: IPC calls arrive in order, so the cwd is in place before its
 * first message, its models or commands, or a resume, which all come later.
 */
export function setChatCwd(chatId: string, cwd: string) {
  if ((cwds.get(chatId) ?? '') === cwd) return
  if (cwd === '') cwds.delete(chatId)
  else cwds.set(chatId, cwd)
  window.desktop.chat.setCwd(chatId, cwd).catch((error: unknown) => fail(chatId, error))
}

/**
 * Puts a Chat that carries on a Session on the Session's backend (Work Item 269). Like `setChatCwd`, the Chat
 * calls it as it renders, before anything else asks the main process about the Chat; only the first call counts.
 */
export function setChatBackend(chatId: string, backend: ChatBackendId) {
  if (starts.has(chatId)) return
  window.desktop.chat.setBackend(chatId, backend).catch((error: unknown) => fail(chatId, error))
}

/** Finds out what a new Chat is on, so its tab can show that backend's view (Work Item 270). It keeps that backend from here on. */
export async function loadChatBackend(chatId: string) {
  // An answer that never comes would leave the tab empty; on the Agent SDK's view, a message then says what is wrong.
  const backend = await window.desktop.chat.backend(chatId).catch(() => DEFAULT_CHAT_BACKEND)
  update(chatId, (state) => ({ ...state, backend: state.backend ?? backend }))
}

/**
 * Starts a Chat the first time this window shows it (Work Item 239). A new Chat (`fresh`: not carrying on
 * a Session) takes the Chat defaults from Settings; one carrying on a Session keeps what Claude Code gives
 * it. Everything that reaches Claude Code waits for this (`started`), so even a message sent at once goes
 * with the defaults; a Chat already started keeps its own, whatever the defaults become.
 */
export function startChat(chatId: string, fresh: boolean) {
  if (starts.has(chatId)) return
  starts.set(chatId, fresh ? takeDefaults(chatId) : Promise.resolve())
}

async function takeDefaults(chatId: string) {
  const { mode, model, effort } = (await window.desktop.app.settings().catch(() => DEFAULT_APP_SETTINGS)).chatDefaults
  update(chatId, (state) => ({ ...state, mode, ...(model ? { model } : {}), ...(effort ? { effort } : {}) }))
  // Claude Code's own default needs no call: a Chat starts in it.
  await Promise.all([
    mode !== DEFAULT_CHAT_DEFAULTS.mode ? window.desktop.chat.setMode(chatId, mode) : undefined,
    model ? window.desktop.chat.setModel(chatId, model) : undefined,
    effort ? window.desktop.chat.setEffort(chatId, effort) : undefined,
  ]).catch((error: unknown) => fail(chatId, error))
}

/** Settles once the Chat has started (`startChat`); at once for one that never did. */
const started = (chatId: string): Promise<void> => starts.get(chatId) ?? Promise.resolve()

/** Sends a message from the user in a Chat; it shows at once, and goes once its Context chips are ready. */
export function sendMessage(chatId: string, text: string, chips: Promise<ContextChip[]> = Promise.resolve([]), images: ChatImage[] = []) {
  listen()
  const entry: ChatEntry = { kind: 'user', text, ...(images.length > 0 ? { images } : {}) }
  update(chatId, (state) => ({ ...state, entries: [...state.entries, entry], running: true, stopping: false, activity: { kind: 'api' }, turnStartedAt: Date.now() }))
  Promise.all([chips, started(chatId)])
    .then(([ready]) => window.desktop.chat.send(chatId, text, ready, images))
    .catch((error: unknown) => fail(chatId, error))
}

/**
 * Stops the turn in progress, from Stop or Escape (Work Item 103). The Chat shows "Stopping…"
 * at once; the main process always answers with a turnEnd, by interrupting Claude Code, by
 * ending a Session that doesn't answer, or at once when the Session is already gone.
 */
export function stopTurn(chatId: string) {
  const state = chats.get(chatId)
  if (!state?.running || state.stopping) return
  update(chatId, (now) => ({ ...now, stopping: true }))
  window.desktop.chat.interrupt(chatId).catch((error: unknown) => fail(chatId, error))
}

/** Answers a tool approval; its card goes at once. */
export function answerApproval(chatId: string, requestId: string, decision: ApprovalDecision) {
  update(chatId, (state) => ({ ...state, approvals: state.approvals.filter((a) => a.requestId !== requestId) }))
  window.desktop.chat.respond(chatId, requestId, decision).catch((error: unknown) => fail(chatId, error))
}

/** Answers what Claude asked; its card goes at once. */
export function answerQuestions(chatId: string, requestId: string, answers: ChatAnswers) {
  update(chatId, (state) => ({ ...state, questions: state.questions.filter((q) => q.requestId !== requestId) }))
  window.desktop.chat.answer(chatId, requestId, answers).catch((error: unknown) => fail(chatId, error))
}

export async function setChatMode(chatId: string, mode: ChatMode) {
  // After the Chat's start, so a new Chat's defaults never land over a choice made as it opened.
  await started(chatId)
  update(chatId, (state) => ({ ...state, mode }))
  const now = await window.desktop.chat.setMode(chatId, mode)
  update(chatId, (state) => ({ ...state, mode: now }))
}

export async function setChatModel(chatId: string, model: string) {
  // After the Chat's start, so a new Chat's defaults never land over a choice made as it opened.
  await started(chatId)
  update(chatId, (state) => ({ ...state, model }))
  await window.desktop.chat.setModel(chatId, model).catch((error: unknown) => fail(chatId, error))
}

/** Sets the Chat's effort from its next message on; undefined goes back to Claude Code's default (Work Item 100). */
export async function setChatEffort(chatId: string, effort: ChatEffort | undefined) {
  // After the Chat's start, so a new Chat's defaults never land over a choice made as it opened.
  await started(chatId)
  update(chatId, (state) => ({ ...state, effort }))
  await window.desktop.chat.setEffort(chatId, effort ?? null).catch((error: unknown) => fail(chatId, error))
}

/** The models the Chat can switch to, asked for once per Session. */
export function chatModels(chatId: string): Promise<ChatModel[]> {
  let list = models.get(chatId)
  if (!list) {
    list = started(chatId)
      .then(() => window.desktop.chat.models(chatId))
      .catch(() => [])
      .then((found) => {
        // Nothing to run the Chat on yet: ask again next time.
        if (found.length === 0) models.delete(chatId)
        return found
      })
    models.set(chatId, list)
  }
  return list
}

/** The Chat's `/commands`, asked for once per Session. */
export function chatCommands(chatId: string): Promise<ChatCommand[]> {
  let list = commands.get(chatId)
  if (!list) {
    list = started(chatId)
      .then(() => window.desktop.chat.commands(chatId))
      .catch(() => [])
    commands.set(chatId, list)
  }
  return list
}

/** Makes a Chat carry on a past Session, showing what was said in it so far; or why it can't (`refused`). */
export async function resumeSession(chatId: string, { id: sessionId, backend }: Pick<PastSession, 'id' | 'backend'>): Promise<ResumeResult['status'] | 'refused'> {
  listen()
  await started(chatId)
  const result = await window.desktop.chat.resume(chatId, sessionId, backend).catch((error: unknown) => fail(chatId, error))
  if (!result) return 'refused'
  if (result.status === 'resumed') {
    commands.delete(chatId)
    models.delete(chatId)
    // A transcript has each plan in one piece.
    update(chatId, (state) => result.transcript.reduce<ChatState>((now, event) => withPlanWhole(applyEvent(now, event, undefined)), { ...EMPTY, mode: state.mode, model: state.model, effort: state.effort, sessionId, backend }))
  }
  return result.status
}

/** True when nothing has happened in the Chat yet. */
export function isEmptyChat(chatId: string): boolean {
  const state = chats.get(chatId)
  return !state || (state.entries.length === 0 && !state.sessionId)
}

/** Ends a Chat's Session and drops its transcript, when its tab closes. */
export function closeChat(chatId: string) {
  chats.delete(chatId)
  commands.delete(chatId)
  models.delete(chatId)
  cwds.delete(chatId)
  starts.delete(chatId)
  void window.desktop.chat.close(chatId)
}

export function useChat(chatId: string): ChatState {
  listen()
  return useSyncExternalStore(
    (listener) => {
      const set = listeners.get(chatId) ?? new Set()
      listeners.set(chatId, set)
      set.add(listener)
      return () => set.delete(listener)
    },
    () => chats.get(chatId) ?? EMPTY,
  )
}
