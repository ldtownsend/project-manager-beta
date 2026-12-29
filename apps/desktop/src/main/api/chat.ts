import type { ContextChip, DesktopApi } from '../../shared/api'
import { chatBackendId } from '../../shared/chatBackend'
import type { createChats } from '../chat'
import type { ChatBackend, ChatBackends } from '../chatBackend'
import { contextChipsText, type DescribedChip } from '../contextChips'
import { claudeFolder } from '../claudeFolder'
import { pathInside } from '../fileSystem'
import { cliWarningDismissal } from '../stateStore'
import type { ItemContext } from './context'

/** The installed Claude Code and its models, which Settings shows whichever backend the Chats use. */
type InstalledClaude = Pick<ReturnType<typeof createChats>, 'cli' | 'defaultModels'>

/**
 * A Work Item chip gets its ID, type and title from the store, when it's a valid
 * Work Item, and with `details`, on T3, the rest of what its block says of it
 * (Work Item 273); a Browser Tab chip its page's text, read from its guest (Work Item 39).
 */
async function describeChip({ shared, items }: ItemContext, chip: ContextChip, details: boolean): Promise<DescribedChip> {
  if (chip.kind === 'browser') {
    const { url, title, guestId } = chip
    const read = shared.options.pageText
    const text = guestId !== undefined && read ? await read(guestId).catch(() => null) : null
    return text ? { kind: 'browser', url, title, text } : { kind: 'browser', url, title }
  }
  if (chip.kind !== 'workItem') return chip
  const file = await items().then(store => store.open(chip.path)).catch(() => null)
  if (file?.status !== 'ok') return chip
  const { id, type, title, state, parent, sections } = file.item
  const item = { id, type, title, ...(details ? { details: { state, parent, sections } } : {}) }
  return { kind: 'workItem', path: file.item.path, item, ...(chip.selection ? { selection: chip.selection } : {}) }
}

export function chatApi(context: ItemContext, backends: ChatBackends, claude: InstalledClaude): DesktopApi['chat'] {
  const { windowId, shared, root } = context
  /**
   * Where the Chat's claude runs: the Workspace root, or the Repo its tab chose (Work Item 61), adding the home repo (Work Item 63).
   * Checked only when a Session must start, so a running Chat carries on once its folder has gone.
   */
  const folderOf = (chats: ChatBackend, chatId: string) => () => claudeFolder(root(), chats.folderOf(windowId, chatId))
  /** The backend the Chat started on. Awaited first by every call, so a Chat's calls reach it in the order they arrive. */
  const chatsOf = (chatId: string) => backends.of(windowId, chatId)
  return {
    cli: async () => {
      const cli = await claude.cli()
      if (cli.status !== 'found') return cli
      const dismissed = await cliWarningDismissal(shared.store).load()
      return { ...cli, warningDismissed: dismissed === cli.version }
    },
    // The dismissal is per machine and per `claude` version: another version is news again (Work Item 110).
    dismissCliWarning: async () => {
      const cli = await claude.cli()
      if (cli.status !== 'found') return
      await cliWarningDismissal(shared.store).save(cli.version)
    },
    send: async (chatId, text, chips = [], images = []) => {
      const workspaceRoot = root()
      const chats = await chatsOf(chatId)
      const onT3 = (await backends.idOf(windowId, chatId)) === 't3'
      const described = await Promise.all(chips.map((chip) => describeChip(context, chip, onT3)))
      const chipText = contextChipsText(described, workspaceRoot)
      await chats.send(windowId, chatId, folderOf(chats, chatId), text, chipText, images)
    },
    defaultModels: () => claude.defaultModels(),
    // Stored before a call sent after it reaches the backend (IPC calls arrive in order, and `chatsOf` keeps it).
    setCwd: async (chatId, cwd) => {
      if (cwd !== '') pathInside(root(), cwd)
      ;(await chatsOf(chatId)).setFolder(windowId, chatId, cwd)
    },
    // Kept by `startOn` before a call sent after it asks for the Chat's backend.
    setBackend: async (chatId, backend) => backends.startOn(windowId, chatId, chatBackendId(backend)),
    backend: (chatId) => backends.idOf(windowId, chatId),
    interrupt: async (chatId) => (await chatsOf(chatId)).interrupt(windowId, chatId),
    close: (chatId) => backends.close(windowId, chatId),
    respond: async (chatId, requestId, decision) => (await chatsOf(chatId)).respond(windowId, chatId, requestId, decision),
    answer: async (chatId, requestId, answers) => (await chatsOf(chatId)).answer(windowId, chatId, requestId, answers),
    setMode: async (chatId, mode) => (await chatsOf(chatId)).setMode(windowId, chatId, mode),
    setModel: async (chatId, model) => (await chatsOf(chatId)).setModel(windowId, chatId, model),
    setEffort: async (chatId, effort) => (await chatsOf(chatId)).setEffort(windowId, chatId, effort),
    models: async (chatId) => {
      const chats = await chatsOf(chatId)
      return chats.models(windowId, chatId, folderOf(chats, chatId))
    },
    commands: async (chatId) => {
      const chats = await chatsOf(chatId)
      return chats.commands(windowId, chatId, folderOf(chats, chatId))
    },
    // Keyed by the Chat's cwd, so a Session started in a Repo is offered, and resumed, from a tab in that Repo (Work Item 62).
    // The chosen backend's, even in a Chat still open on the other one (Work Item 263).
    sessions: async (chatId) => {
      const chats = await chatsOf(chatId)
      const backend = await backends.chosen()
      const sessions = await backends.byId(backend).sessions(windowId, chatId, folderOf(chats, chatId))
      return sessions.map((session) => ({ ...session, backend }))
    },
    resume: async (chatId, sessionId, backend) => {
      const id = await backends.idOf(windowId, chatId)
      if (id !== (backend === undefined ? await backends.chosen() : chatBackendId(backend))) return { status: 'otherBackend' }
      const chats = backends.byId(id)
      return chats.resume(windowId, chatId, folderOf(chats, chatId), sessionId)
    },
    // A running Session keeps the reach it started with, so its tab says when the checked Repos have changed since (Work Item 137).
    needsRestart: async (chatId) => {
      const chats = await chatsOf(chatId)
      return chats.needsRestart(windowId, chatId, folderOf(chats, chatId))
    },
    restart: async (chatId) => (await chatsOf(chatId)).restart(windowId, chatId),
  }
}
