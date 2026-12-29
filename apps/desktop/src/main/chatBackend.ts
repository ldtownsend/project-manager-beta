import type { ApprovalDecision, ChatAnswers, ChatBackendId, ChatCommand, ChatEffort, ChatImage, ChatMode, ChatModel, PastSession, ResumeResult } from '../shared/api'
import type { ClaudeFolder } from './claudeFolder'

/** Finds where a Chat runs; asked only when a Session must start (or there's none to ask). */
export type FolderOf = () => Promise<ClaudeFolder>

/**
 * What runs Chats: the Agent SDK (`chat.ts`) or T3 (`t3Chat.ts`), chosen in Settings (Work Item 263).
 * Each reports its work as the same `ChatEvent`s, through the `emit` it is created with, so
 * the window shows a Chat alike on either. A Chat is known by its window and its id there.
 */
export interface ChatBackend {
  /** Sends a message, starting the Chat's Session on the first one. `context` is the Context chips' text block, sent after the user's text. */
  send(windowId: number, chatId: string, folder: FolderOf, text: string, context?: string | null, images?: ChatImage[]): Promise<void>
  /** Stops the turn in progress; it always ends with an `interrupted` turnEnd. */
  interrupt(windowId: number, chatId: string): Promise<void>
  /** Answers a `permissionRequest`; one already answered or withdrawn is ignored. */
  respond(windowId: number, chatId: string, requestId: string, decision: ApprovalDecision): Promise<void>
  /** Answers a `questionRequest`; one already answered or withdrawn is ignored. */
  answer(windowId: number, chatId: string, requestId: string, answers: ChatAnswers): Promise<void>
  /** Resolves to the mode now in effect. */
  setMode(windowId: number, chatId: string, mode: ChatMode): Promise<ChatMode>
  setModel(windowId: number, chatId: string, model: string): Promise<void>
  /** Null goes back to the model's default. */
  setEffort(windowId: number, chatId: string, effort: ChatEffort | null): Promise<void>
  models(windowId: number, chatId: string, folder: FolderOf): Promise<ChatModel[]>
  commands(windowId: number, chatId: string, folder: FolderOf): Promise<ChatCommand[]>
  /** This backend's past Chat Sessions in the Chat's folder, newest first. The Chat itself may be on the other backend. */
  sessions(windowId: number, chatId: string, folder: FolderOf): Promise<Omit<PastSession, 'backend'>[]>
  resume(windowId: number, chatId: string, folder: FolderOf, sessionId: string): Promise<ResumeResult>
  /** Sets the Workspace-relative folder the Chat's Sessions run in, `''` for the Workspace root. */
  setFolder(windowId: number, chatId: string, folder: string): void
  folderOf(windowId: number, chatId: string): string
  /** Whether the running Session has another reach than the checked Repos give now (Work Item 137). */
  needsRestart(windowId: number, chatId: string, folder: FolderOf): Promise<boolean>
  restart(windowId: number, chatId: string): void
  /** Ends a Chat: its Session, and what was chosen for it. */
  close(windowId: number, chatId: string): void
  /** Ends every Chat in a window, when it closes or reloads. */
  closeWindow(windowId: number): void
  /** Ends every Chat, when the app quits. */
  closeAll(): void
}

/**
 * The one place a Chat's backend is picked (Work Item 263): the one `chosen` when the Chat is
 * first asked anything, which its tab does as it opens, and kept until the Chat is closed. One
 * carrying on a Session is on the Session's backend instead (`startOn`).
 */
export function createChatBackends(backends: Record<ChatBackendId, ChatBackend>, chosen: () => Promise<ChatBackendId>) {
  /**
   * Each open Chat's backend. Held as a promise, so calls that arrive while the setting is
   * being read all wait on the same one and still reach the backend in the order they came.
   */
  const open = new Map<number, Map<string, Promise<ChatBackendId>>>()

  function keep(windowId: number, chatId: string, id: Promise<ChatBackendId>) {
    const chats = open.get(windowId) ?? new Map<string, Promise<ChatBackendId>>()
    open.set(windowId, chats)
    chats.set(chatId, id)
    // A failure isn't kept: the Chat's next call asks again.
    id.catch(() => {
      if (chats.get(chatId) === id) chats.delete(chatId)
    })
    return id
  }
  const idOf = (windowId: number, chatId: string) => open.get(windowId)?.get(chatId) ?? keep(windowId, chatId, chosen())

  return {
    /** The id of the backend new Chats use now, whose Sessions are the ones Past Sessions offers. */
    chosen,
    byId: (id: ChatBackendId): ChatBackend => backends[id],

    /** The Chat's own backend, by id. */
    idOf,
    of: async (windowId: number, chatId: string): Promise<ChatBackend> => backends[await idOf(windowId, chatId)],

    /**
     * Puts a Chat carrying on a Session on the Session's backend, whichever is chosen now: call before
     * anything else is asked of the Chat, which otherwise has its backend already.
     */
    startOn(windowId: number, chatId: string, id: ChatBackendId) {
      if (!open.get(windowId)?.has(chatId)) void keep(windowId, chatId, Promise.resolve(id))
    },

    /** Ends a Chat; one opened with the same id afterwards is a new Chat. */
    async close(windowId: number, chatId: string): Promise<void> {
      const id = open.get(windowId)?.get(chatId)
      open.get(windowId)?.delete(chatId)
      if (id) backends[await id].close(windowId, chatId)
    },

    closeWindow(windowId: number) {
      open.delete(windowId)
      for (const backend of Object.values(backends)) backend.closeWindow(windowId)
    },

    closeAll() {
      open.clear()
      for (const backend of Object.values(backends)) backend.closeAll()
    },
  }
}

export type ChatBackends = ReturnType<typeof createChatBackends>
