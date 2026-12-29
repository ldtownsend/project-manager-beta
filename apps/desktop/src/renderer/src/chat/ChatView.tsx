import type { DockviewPanelApi, IDockviewPanelProps } from 'dockview-react'
import { ArrowUp, FastForward, FileText, Gauge, Hand, History, MessageCirclePlus, Pause, Plus, Square, SquareSlash, X, Zap, type LucideIcon } from 'lucide-react'
import { useEffect, useLayoutEffect, useRef, useState, type ReactNode } from 'react'
import { CHAT_EFFORTS, CHAT_IMAGE_MAX_COUNT, type ApprovalDecision, type ChatActivity, type ChatCommand, type ChatEffort, type ChatImage, type ChatMode, type ChatModel, type ClaudeCli, type PastSession } from '../../../shared/api'
import { lineDiff, looksLikePath, type DiffRow } from '../../../shared/chatFiles'
import { WORK_ITEM_DRAG_TYPE, type FileItem, type PanelParams } from '../shell/items'
import { useFocusWhenActive } from '../shell/focusWhenActive'
import { openNewChat, openPastSession } from '../shell/tabs'
import {
  answerApproval,
  chatCommands,
  chatModels,
  isEmptyChat,
  resumeSession,
  setChatBackend,
  sendMessage,
  setChatCwd,
  setChatEffort,
  setChatMode,
  setChatModel,
  startChat,
  stopTurn,
  useChat,
  type Approval,
  type ChatEntry,
} from './chatStore'
import { imageFiles, imageUrl, toChatImage } from './chatImages'
import { dismissCliWarning, useClaudeCli } from './cliStore'
import { commandMatches as matchCommands, commandQuery, completeCommand } from '../../../shared/chatCommands'
import { mentionQuery, useContextChips, useMentionOptions, type ChipView, type MentionOption } from './contextChips'
import { ChatFiles, ChatShell, FileLink, ReplyText } from './fileLinks'
import { MODE_LABELS } from './modes'
import { ReachNotice } from './ReachNotice'

const TITLE_LENGTH = 40
/** The message list's padding (`p-4`), which an exchange's offset includes. */
const LIST_PADDING = 16

/** The transcript as exchanges: each sent message with the replies to it; anything before the first message is one more (Work Item 99). */
function exchanges(entries: ChatEntry[]): { start: number; items: ChatEntry[] }[] {
  const groups: { start: number; items: ChatEntry[] }[] = []
  entries.forEach((entry, index) => {
    if (entry.kind === 'user' || groups.length === 0) groups.push({ start: index, items: [] })
    groups[groups.length - 1].items.push(entry)
  })
  return groups
}

/** A Chat is named after its first message. */
function chatTitle(text: string): string {
  return text.length > TITLE_LENGTH ? `${text.slice(0, TITLE_LENGTH - 1)}…` : text
}

/** A Chat tab: talks to Claude Code through the Agent SDK (#10), in the Workspace root or the Repo it was opened in (Work Item 61). */
export function ChatView({ params, api, containerApi }: IDockviewPanelProps<PanelParams>) {
  const item = params.item?.kind === 'chat' ? params.item : undefined
  const chatId = item?.id ?? ''
  // Before any effect below or in a child asks the main process for anything (see setChatCwd).
  if (chatId && item?.sessionId) setChatBackend(chatId, item.backend ?? 'agentSdk')
  if (chatId) setChatCwd(chatId, item?.cwd ?? '')
  // A new Chat takes the Chat defaults from Settings; one carrying on a Session doesn't (Work Item 239).
  if (chatId) startChat(chatId, !item?.sessionId)
  const { entries, running, stopping, activity, turnStartedAt, approvals, mode, model, effort, sessionId, backend } = useChat(chatId)
  const cli = useClaudeCli()
  const [draft, setDraft] = useState('')
  const [images, setImages] = useState<ChatImage[]>([])
  const [notice, setNotice] = useState<string | null>(null)
  /** The exchange whose sent message is pinned at the top of the list while its replies scroll (Work Item 99). */
  const [pinned, setPinned] = useState<number | null>(null)
  const messages = useRef<HTMLDivElement>(null)
  const section = useRef<HTMLElement>(null)
  const context = useContextChips(containerApi, chatId)

  // A Work Item dragged over the Chat is for a Context chip, not for the tab area to open (#45).
  useEffect(() => {
    const listener = containerApi.onWillShowOverlay((event) => {
      const native = event.nativeEvent
      const overChat = native.target instanceof Node && section.current?.contains(native.target)
      const types = 'dataTransfer' in native ? native.dataTransfer?.types : undefined
      // A Work Item dragged over the Chat is for a Context chip, and an image file is for the message.
      if (overChat && (types?.includes(WORK_ITEM_DRAG_TYPE) || types?.includes('Files'))) event.preventDefault()
    })
    return () => listener.dispose()
  }, [containerApi])

  // A Chat restored with the layout, or opened from Past Sessions, carries on its Session.
  const resumeId = item?.sessionId
  useEffect(() => {
    if (!resumeId || !isEmptyChat(chatId)) return
    void resumeSession(chatId, { id: resumeId, backend: item.backend ?? 'agentSdk' }).then((status) => {
      if (status === 'inUse') setNotice('This Session is open in another Chat, so it starts afresh here.')
    })
  }, [chatId, resumeId, item?.backend])

  // Remember the Session in the tab's saved params, so it can be resumed after a restart.
  useEffect(() => {
    if (item && sessionId && item.sessionId !== sessionId) api.updateParameters({ item: { ...item, sessionId, backend } })
  }, [api, item, sessionId, backend])

  // A resumed Chat takes its title from its first message, as a new one does.
  const firstPrompt = entries.find((entry) => entry.kind === 'user')?.text
  useEffect(() => {
    if (firstPrompt && api.title === 'Chat') api.setTitle(chatTitle(firstPrompt))
  }, [api, firstPrompt])

  // Follow the reply as it streams in. Only the message list scrolls: `scrollIntoView` would
  // also scroll every ancestor, and a Chat in a hidden tab once dragged the whole window down.
  useEffect(() => {
    const list = messages.current
    if (list) list.scrollTop = list.scrollHeight
    updatePinned()
  }, [entries, approvals])

  // The last exchange whose top has scrolled away while some of it is still on screen: its
  // message is the one stuck at the top (Work Item 99).
  function updatePinned() {
    const list = messages.current
    if (!list) return
    let stuck: number | null = null
    for (const group of list.querySelectorAll<HTMLElement>('[data-exchange]')) {
      const top = group.offsetTop - LIST_PADDING
      if (top < list.scrollTop && top + group.offsetHeight > list.scrollTop) stuck = Number(group.dataset.exchange)
    }
    setPinned(stuck)
  }

  /** Scrolls the list back to where an exchange's message was sent. */
  function jumpTo(start: number) {
    const list = messages.current
    const group = list?.querySelector<HTMLElement>(`[data-exchange="${start}"]`)
    if (list && group) list.scrollTop = Math.max(0, group.offsetTop - LIST_PADDING)
  }

  function send(text = draft.trim()) {
    if ((!text && images.length === 0) || running) return
    if (!entries.some((entry) => entry.kind === 'user')) api.setTitle(chatTitle(text || 'Image'))
    setDraft('')
    setImages([])
    setNotice(null)
    sendMessage(chatId, text, context.take(), images)
  }

  /** Adds pasted or dropped images to the message, made ready for Claude. */
  async function addImages(files: File[]) {
    try {
      const ready = await Promise.all(files.map(toChatImage))
      setImages((now) => {
        const all = [...now, ...ready]
        if (all.length > CHAT_IMAGE_MAX_COUNT) setNotice(`A message can carry at most ${CHAT_IMAGE_MAX_COUNT} images.`)
        return all.slice(0, CHAT_IMAGE_MAX_COUNT)
      })
    } catch (error) {
      setNotice(error instanceof Error ? error.message : String(error))
    }
  }

  async function openSession(session: PastSession) {
    // An empty Chat takes the Session itself; otherwise it opens in a Chat of its own.
    if (isEmptyChat(chatId)) {
      const status = await resumeSession(chatId, session)
      // Open in another Chat, or another backend's than this Chat's (Work Item 263): its own tab, or a new one, has it.
      if (status === 'inUse' || status === 'otherBackend') openPastSession(containerApi, session, item?.cwd)
      else if (status === 'resumed') api.setTitle(chatTitle(session.title))
    } else {
      openPastSession(containerApi, session, item?.cwd)
    }
  }

  return (
    <ChatShell value={containerApi}>
      <ChatFiles cwd={item?.cwd ?? ''} backend="agentSdk">
        <section
          ref={section}
          aria-label="Chat"
          className="flex h-full flex-col"
          onKeyDown={(event) => {
            // Escape stops the turn, like Stop, from anywhere in the Chat (Work Item 103). A list that
            // handled it first (autocomplete, Past Sessions) has closed instead; a native picker never lets it through.
            if (event.key !== 'Escape' || event.defaultPrevented || event.nativeEvent.isComposing) return
            if (!running) return
            event.preventDefault()
            stopTurn(chatId)
          }}
          onDragOver={(event) => {
            if (event.dataTransfer.types.includes('Files')) {
              event.preventDefault()
              event.dataTransfer.dropEffect = 'copy'
              return
            }
            if (!event.dataTransfer.types.includes(WORK_ITEM_DRAG_TYPE)) return
            event.preventDefault()
            event.dataTransfer.dropEffect = 'move'
          }}
          onDrop={(event) => {
            const dropped = imageFiles(event.dataTransfer)
            if (dropped.length > 0) {
              event.preventDefault()
              void addImages(dropped)
              return
            }
            const path = event.dataTransfer.getData(WORK_ITEM_DRAG_TYPE)
            if (!path) return
            event.preventDefault()
            context.add({ kind: 'workItem', path })
          }}
        >
          <CliStatus cli={cli} />
          <ReachNotice chatId={chatId} running={running} />
          <header className="border-border flex items-center gap-1 border-b py-1 pr-2 pl-4">
            <h2 className={`min-w-0 truncate text-sm font-semibold ${firstPrompt === undefined ? 'text-muted-foreground' : ''}`}>
              {firstPrompt === undefined ? 'New chat' : chatTitle(firstPrompt)}
            </h2>
            <div className="ml-auto flex items-center">
              <PastSessions chatId={chatId} onOpen={(session) => void openSession(session)} />
              <button
                type="button"
                aria-label="New session"
                title="New session"
                className="text-muted-foreground hover:bg-muted hover:text-foreground rounded p-1"
                onClick={() => openNewChat(containerApi, item?.cwd)}
              >
                <MessageCirclePlus aria-hidden className="size-4" />
              </button>
            </div>
          </header>
          <div ref={messages} data-messages className="relative min-h-0 flex-1 space-y-3 overflow-auto p-4" onScroll={updatePinned}>
            {notice && <p className="text-muted-foreground text-xs">{notice}</p>}
            {entries.length === 0 && !notice && !running && <Welcome />}
            {exchanges(entries).map((group) => (
              <div key={group.start} data-exchange={group.start} className="space-y-3">
                {group.items.map((entry, offset) => (
                  <Entry
                    key={group.start + offset}
                    entry={entry}
                    joined={isStep(group.items[offset + 1])}
                    pinned={pinned === group.start}
                    onJump={() => jumpTo(group.start)}
                  />
                ))}
              </div>
            ))}
            {running && <TurnStatus activity={activity} waitingForUser={approvals.length > 0} stopping={stopping} since={turnStartedAt} />}
          </div>
          {approvals.length > 0 ? (
            // Claude waits on one answer at a time; the composer comes back once every request is answered.
            <ApprovalCard
              key={approvals[0].requestId}
              api={api}
              approval={approvals[0]}
              onAnswer={(decision) => answerApproval(chatId, approvals[0].requestId, decision)}
            />
          ) : (
            <Composer
              api={api}
              chatId={chatId}
              draft={draft}
              setDraft={setDraft}
              images={images}
              onRemoveImage={(index) => setImages((now) => now.filter((_, i) => i !== index))}
              chips={context.chips}
              onRemoveChip={context.remove}
              mode={mode}
              model={model}
              effort={effort}
              running={running}
              stopping={stopping}
              onSend={send}
              onMention={context.add}
              onImages={(files) => void addImages(files)}
            />
          )}
        </section>
      </ChatFiles>
    </ChatShell>
  )
}

const MODES: { mode: ChatMode; label: string; Icon: LucideIcon }[] = [
  { mode: 'default', label: MODE_LABELS.default, Icon: Hand },
  { mode: 'acceptEdits', label: MODE_LABELS.acceptEdits, Icon: FastForward },
  { mode: 'plan', label: MODE_LABELS.plan, Icon: Pause },
  { mode: 'auto', label: MODE_LABELS.auto, Icon: Zap },
]

/**
 * default, acceptEdits, plan and auto, as in Claude Code, as a pill with the mode's icon. Bypass mode isn't offered (#10).
 * A native select under the pill keeps the list keyboard- and screen-reader-friendly.
 */
function ModeSwitcher({ mode, onChange }: { mode: ChatMode; onChange: (mode: ChatMode) => void }) {
  const { Icon } = MODES.find((m) => m.mode === mode) ?? MODES[0]
  return (
    <label className="bg-muted hover:bg-accent text-foreground flex cursor-pointer items-center gap-1 rounded-md px-1.5 py-0.5">
      <Icon aria-hidden className="size-3.5" />
      <select
        aria-label="Permission mode"
        value={mode}
        className="cursor-pointer appearance-none bg-transparent outline-none [field-sizing:content]"
        onChange={(event) => onChange(event.target.value as ChatMode)}
      >
        {MODES.map((m) => (
          <option key={m.mode} value={m.mode}>
            {m.label}
          </option>
        ))}
      </select>
    </label>
  )
}

/** The composer's footer pickers (model, effort): plain muted text until hovered. */
const FOOTER_SELECT =
  'text-muted-foreground hover:text-foreground hover:bg-muted cursor-pointer appearance-none rounded bg-transparent px-1 py-0.5 outline-none [field-sizing:content] focus-visible:ring-1 focus-visible:ring-[var(--chat-mode)] disabled:cursor-default disabled:opacity-50'

/**
 * The Chat's model, from the list Claude Code gives. Asking for that list starts the Session, so it's
 * asked for only when the pointer or focus reaches the menu, not whenever a Chat opens.
 */
function ModelSwitcher({ chatId, model, onChange }: { chatId: string; model?: string; onChange: (model: string) => void }) {
  const [models, setModels] = useState<ChatModel[] | null>(null)

  function load() {
    if (models === null) void chatModels(chatId).then(setModels)
  }

  const list = models ?? []
  // The chosen alias, else the row whose alias stands for the model the Session started on.
  const current = list.find((m) => m.value === model) ?? list.find((m) => model !== undefined && m.resolvedModel === model)
  const options = current || model === undefined ? list : [...list, { value: model, displayName: model, description: '' }]
  return (
    <select
      aria-label="Model"
      title="Model"
      value={current?.value ?? model ?? ''}
      className={`${FOOTER_SELECT} max-w-40`}
      onPointerEnter={load}
      onFocus={load}
      onChange={(event) => onChange(event.target.value)}
    >
      {options.length === 0 && <option value={model ?? ''}>{model ?? 'Default'}</option>}
      {options.map((m) => (
        <option key={m.value} value={m.value} title={m.description}>
          {m.displayName}
        </option>
      ))}
    </select>
  )
}

/**
 * How much effort Claude puts into its thinking, from the next message on (Work Item 100):
 * the levels the chosen model takes, or disabled when it has no effort setting.
 */
function EffortSwitcher({ chatId, model, effort, onChange }: { chatId: string; model?: string; effort?: ChatEffort; onChange: (effort: ChatEffort | undefined) => void }) {
  const [models, setModels] = useState<ChatModel[] | null>(null)

  function load() {
    if (models === null) void chatModels(chatId).then(setModels)
  }

  // The chosen model's row; before a model is known, the default's (the first listed).
  const current =
    models?.find((m) => m.value === model) ?? models?.find((m) => model !== undefined && m.resolvedModel === model) ?? (model === undefined ? models?.[0] : undefined)
  // Until the list is known, every level is offered; once it is, only the model's own.
  const known = models !== null && models.length > 0
  const levels: readonly ChatEffort[] = known ? (current?.effortLevels ?? []) : CHAT_EFFORTS
  const unsupported = known && levels.length === 0
  return (
    <label className="text-muted-foreground flex items-center" title={unsupported ? 'This model has no effort setting.' : 'Effort'}>
      <Gauge aria-hidden className="size-3.5" />
      <select
        aria-label="Effort"
        value={levels.includes(effort as ChatEffort) ? effort : ''}
        disabled={unsupported}
        className={FOOTER_SELECT}
        onPointerEnter={load}
        onFocus={load}
        onChange={(event) => onChange(event.target.value === '' ? undefined : (event.target.value as ChatEffort))}
      >
        <option value="">{unsupported ? 'Not for this model' : 'Default'}</option>
        {levels.map((level) => (
          <option key={level} value={level}>
            {level}
          </option>
        ))}
      </select>
    </label>
  )
}

/** The past Chat Sessions started in this Chat's cwd, newest first; choosing one resumes it there (Work Item 62). */
function PastSessions({ chatId, onOpen }: { chatId: string; onOpen: (session: PastSession) => void }) {
  const [sessions, setSessions] = useState<PastSession[] | null>(null)
  const open = sessions !== null

  async function toggle() {
    if (open) setSessions(null)
    else setSessions(await window.desktop.chat.sessions(chatId))
  }

  return (
    <div
      className="relative"
      onKeyDown={(event) => {
        // Escape closes the list; the Chat's own Escape (stop the turn) doesn't fire for it.
        if (event.key !== 'Escape' || !open) return
        event.preventDefault()
        setSessions(null)
      }}
    >
      <button
        type="button"
        aria-label="Past Sessions"
        title="Past Sessions"
        aria-expanded={open}
        className={`hover:bg-muted hover:text-foreground rounded p-1 ${open ? 'bg-muted text-foreground' : 'text-muted-foreground'}`}
        onClick={() => void toggle()}
      >
        <History aria-hidden className="size-4" />
      </button>
      {open && (
        <div className="border-border bg-popover absolute right-0 z-20 mt-1 max-h-80 w-80 overflow-auto rounded-lg border text-xs shadow-lg">
          {sessions.length === 0 ? (
            <p className="text-muted-foreground p-3">No past Chat Sessions in this Workspace yet.</p>
          ) : (
            <ul aria-label="Past Sessions" className="p-1">
              {sessions.map((session) => (
                <li key={session.id}>
                  <button
                    type="button"
                    className="hover:bg-muted flex w-full items-baseline gap-2 rounded px-2 py-1.5 text-left"
                    onClick={() => {
                      setSessions(null)
                      onOpen(session)
                    }}
                  >
                    <span className="truncate">{session.title}</span>
                    <span className="text-muted-foreground ml-auto shrink-0">{new Date(session.lastModified).toLocaleString()}</span>
                  </button>
                </li>
              ))}
            </ul>
          )}
        </div>
      )}
    </div>
  )
}

/** An empty Chat's greeting, in the middle of the list. */
function Welcome() {
  return (
    <div className="flex h-full flex-col items-center justify-center gap-2 px-6 text-center">
      <p className="text-xl font-semibold">Claude Code</p>
      <p className="text-muted-foreground max-w-72 text-sm">What to do first? Ask about this Workspace, or we can start on a change.</p>
    </div>
  )
}

/** The old against new text of an approval for an edit, when it is one. */
function approvalDiff(approval: Approval): DiffRow[] | undefined {
  const { toolName, input } = approval
  if (toolName === 'Edit' && typeof input.old_string === 'string' && typeof input.new_string === 'string') return lineDiff(input.old_string, input.new_string)
  return undefined
}

/**
 * Claude asking to use a tool, in place of the composer: numbered choices, Yes (once), Yes and don't
 * ask again (writes the rule to settings.local.json) and No. 1–3 pick one, arrows and Enter too, and Escape is No.
 */
function ApprovalCard({ api, approval, onAnswer }: { api: DockviewPanelApi; approval: Approval; onAnswer: (decision: ApprovalDecision) => void }) {
  const title = approval.title ?? `Claude wants to use ${approval.toolName}`
  const subject = toolSummary(approval.input)
  const diff = approvalDiff(approval)
  const choices: { decision: ApprovalDecision; label: string }[] = [
    { decision: 'allowOnce', label: 'Yes' },
    ...(approval.canAlwaysAllow ? [{ decision: 'alwaysAllow' as const, label: 'Yes, and don’t ask again' }] : []),
    { decision: 'deny', label: 'No' },
  ]
  const [selected, setSelected] = useState(0)
  const card = useRef<HTMLDivElement>(null)
  // The card takes the keys the composer had, so 1, 2, 3 answer without a click.
  useFocusWhenActive(api, () => card.current?.querySelector<HTMLButtonElement>('[data-selected]'))

  return (
    <div
      ref={card}
      role="dialog"
      aria-label={title}
      className="pm-composer bg-card m-2 mt-0 space-y-2 rounded-xl border p-3"
      onKeyDown={(event) => {
        if (event.nativeEvent.isComposing || event.metaKey || event.ctrlKey || event.altKey) return
        const picked = Number(event.key)
        if (Number.isInteger(picked) && picked >= 1 && picked <= choices.length) {
          event.preventDefault()
          onAnswer(choices[picked - 1].decision)
        } else if (event.key === 'Escape') {
          // No, rather than stopping the turn: the Chat's own Escape doesn't fire for it.
          event.preventDefault()
          onAnswer('deny')
        } else if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
          event.preventDefault()
          const next = (selected + (event.key === 'ArrowDown' ? 1 : -1) + choices.length) % choices.length
          setSelected(next)
          card.current?.querySelectorAll<HTMLButtonElement>('[data-choice]')[next]?.focus()
        }
      }}
    >
      <p className="font-semibold">{title}</p>
      {approval.description && <p className="text-muted-foreground text-xs">{approval.description}</p>}
      {diff ? (
        <div className="border-border overflow-hidden rounded-md border text-xs">
          <Diff rows={diff} />
        </div>
      ) : (
        <pre className="bg-muted max-h-48 overflow-auto rounded-md p-2 font-mono text-xs whitespace-pre-wrap">{subject || JSON.stringify(approval.input, null, 2)}</pre>
      )}
      <div className="space-y-0.5">
        {choices.map((choice, index) => (
          <button
            key={choice.decision}
            type="button"
            data-choice
            data-selected={index === selected || undefined}
            aria-keyshortcuts={String(index + 1)}
            className={`flex w-full items-center gap-3 rounded-md px-2 py-1.5 text-left outline-none ${
              index === selected ? 'bg-[var(--chat-choice)] text-white' : 'hover:bg-muted'
            }`}
            onFocus={() => setSelected(index)}
            onMouseEnter={() => setSelected(index)}
            onClick={() => onAnswer(choice.decision)}
          >
            <span aria-hidden className={`w-3 text-center ${index === selected ? '' : 'text-muted-foreground'}`}>
              {index + 1}
            </span>
            <span>{choice.label}</span>
            {choice.decision === 'deny' && (
              <span aria-hidden className={`ml-auto text-xs ${index === selected ? 'text-white/80' : 'text-muted-foreground'}`}>
                Esc
              </span>
            )}
          </button>
        ))}
      </div>
    </div>
  )
}

/** What the next message carries besides its text: the last focused tab, and any added with `@` or a drop, as pills in the composer's footer. */
function ContextChips({ chips, onRemove }: { chips: ChipView[]; onRemove: (chip: ChipView) => void }) {
  if (chips.length === 0) return null
  return (
    <ul aria-label="Context chips" className="flex min-w-0 flex-wrap gap-1">
      {chips.map((chip) => (
        <li
          key={`${chip.item.kind}:${chip.address}`}
          aria-label={chip.label}
          title={chip.address}
          className="bg-muted text-muted-foreground flex items-center gap-1 rounded-md py-0.5 pr-0.5 pl-1.5"
        >
          <FileText aria-hidden className="size-3 shrink-0" />
          <span className="text-foreground max-w-48 truncate">{chip.label}</span>
          <button type="button" aria-label={`Remove ${chip.label}`} className="hover:text-foreground rounded p-0.5" onClick={() => onRemove(chip)}>
            <X aria-hidden className="size-3" />
          </button>
        </li>
      ))}
    </ul>
  )
}

/** Images waiting to go with the next message, each with a button to take it out. */
function PendingImages({ images, onRemove }: { images: ChatImage[]; onRemove: (index: number) => void }) {
  if (images.length === 0) return null
  return (
    <ul aria-label="Images" className="flex flex-wrap gap-2 px-3 pt-3">
      {images.map((image, index) => (
        <li key={index} aria-label={`Image ${index + 1}`} className="relative">
          <img src={imageUrl(image)} alt="" className="border-border h-14 max-w-28 rounded-md border object-cover" />
          <button
            type="button"
            aria-label={`Remove image ${index + 1}`}
            className="bg-background border-border text-muted-foreground hover:text-foreground absolute -top-1.5 -right-1.5 rounded-full border p-0.5"
            onClick={() => onRemove(index)}
          >
            <X aria-hidden className="size-2.5" />
          </button>
        </li>
      ))}
    </ul>
  )
}

/**
 * The composer, as in the Claude Code extension: one rounded box, the message on top and a footer with
 * images, commands, model, effort, Context chips, the mode and send. Autocomplete for `/commands`
 * and `@` for Context chips opens above it. Its border takes the mode's colour.
 */
function Composer({
  api,
  chatId,
  draft,
  setDraft,
  images,
  onRemoveImage,
  chips,
  onRemoveChip,
  mode,
  model,
  effort,
  running,
  stopping,
  onSend,
  onMention,
  onImages,
}: {
  api: DockviewPanelApi
  chatId: string
  draft: string
  setDraft: (draft: string) => void
  images: ChatImage[]
  onRemoveImage: (index: number) => void
  chips: ChipView[]
  onRemoveChip: (chip: ChipView) => void
  mode: ChatMode
  model?: string
  effort?: ChatEffort
  running: boolean
  stopping: boolean
  onSend: () => void
  onMention: (item: FileItem) => void
  onImages: (files: File[]) => void
}) {
  const [commands, setCommands] = useState<ChatCommand[]>([])
  const [selected, setSelected] = useState(0)
  const [dismissed, setDismissed] = useState(false)
  const box = useRef<HTMLTextAreaElement>(null)
  const picker = useRef<HTMLInputElement>(null)
  // The box has focus whenever this Chat is the active tab, so typing starts the message without a click (Work Item 184).
  useFocusWhenActive(api, () => box.current)

  // The box grows a line at a time with what's typed, up to half the Chat's height, and
  // only then scrolls inside; it shrinks back as text goes (Work Item 101).
  useLayoutEffect(() => {
    const area = box.current
    if (!area) return
    area.style.height = 'auto'
    const borders = area.offsetHeight - area.clientHeight
    const wanted = area.scrollHeight + borders
    const max = Math.floor((area.closest('section')?.clientHeight ?? 0) / 2)
    const capped = max > 0 && wanted > max
    area.style.height = `${capped ? max : wanted}px`
    area.style.overflowY = capped ? 'auto' : 'hidden'
  }, [draft])

  // Typed commands go to Claude Code as they are; the list only helps type them,
  // at the start of the message or anywhere later, and finds a plugin's skills by their own name.
  const typing = commandQuery(draft)
  const wantsCommands = typing !== undefined
  useEffect(() => {
    if (wantsCommands) void chatCommands(chatId).then(setCommands)
  }, [chatId, wantsCommands])
  const commandMatches = typing === undefined || dismissed ? [] : matchCommands(commands, typing)
  const mentioning = dismissed ? undefined : mentionQuery(draft)
  const mentions = useMentionOptions(mentioning)
  const matches: (ChatCommand | MentionOption)[] = mentioning === undefined ? commandMatches : mentions
  const choice = matches[Math.min(selected, matches.length - 1)]

  function complete(option: ChatCommand | MentionOption) {
    if ('item' in option) {
      // `@name` makes a chip and leaves the message.
      onMention(option.item)
      setDraft(draft.replace(/@[^\s@]*$/, ''))
    } else {
      setDraft(completeCommand(draft, option.name))
    }
    setSelected(0)
  }

  /** The `/` button starts a command, as typing `/` does. */
  function startCommand() {
    setDraft(draft === '' || /\s$/.test(draft) ? `${draft}/` : `${draft} /`)
    setSelected(0)
    setDismissed(false)
    box.current?.focus()
  }

  return (
    <form
      className="pm-composer bg-card relative m-2 mt-0 rounded-xl border"
      data-mode={mode}
      onSubmit={(event) => {
        event.preventDefault()
        onSend()
      }}
    >
      {matches.length > 0 && (
        <ul
          role="listbox"
          aria-label={mentioning === undefined ? 'Commands' : 'Add to the message'}
          className="border-border bg-popover absolute bottom-full left-0 mb-1 max-h-60 w-96 max-w-full overflow-auto rounded-lg border p-1 text-xs shadow-lg"
        >
          {matches.map((option) => (
            <li
              key={'item' in option ? option.item.path : option.name}
              role="option"
              aria-label={'item' in option ? option.label : undefined}
              aria-selected={option === choice}
              className={`flex cursor-pointer gap-2 rounded px-2 py-1 ${option === choice ? 'bg-muted' : ''}`}
              onMouseDown={(event) => {
                event.preventDefault()
                complete(option)
              }}
            >
              {'item' in option ? (
                <>
                  <span className="truncate">{option.label}</span>
                  <span className="text-muted-foreground ml-auto truncate">{option.item.path}</span>
                </>
              ) : (
                <>
                  <span className="font-mono">/{option.name}</span>
                  {option.argumentHint && <span className="text-muted-foreground font-mono">{option.argumentHint}</span>}
                  <span className="text-muted-foreground truncate">{option.description}</span>
                </>
              )}
            </li>
          ))}
        </ul>
      )}
      <PendingImages images={images} onRemove={onRemoveImage} />
      <textarea
        ref={box}
        aria-label="Message Claude"
        placeholder="Ask Claude… / for commands, @ to add a note, Work Item or canvas"
        rows={1}
        value={draft}
        className="placeholder:text-muted-foreground block min-h-11 w-full resize-none bg-transparent px-3 pt-3 pb-1 outline-none"
        onChange={(event) => {
          setDraft(event.target.value)
          setSelected(0)
          setDismissed(false)
        }}
        onPaste={(event) => {
          const files = imageFiles(event.clipboardData)
          if (files.length === 0) return
          // A pasted screenshot is only an image; anything that is text as well pastes its text too.
          if (!event.clipboardData.types.includes('text/plain')) event.preventDefault()
          onImages(files)
        }}
        onKeyDown={(event) => {
          // Leave keys alone while an input method is composing.
          if (event.nativeEvent.isComposing) return
          if (choice) {
            if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
              event.preventDefault()
              const step = event.key === 'ArrowDown' ? 1 : -1
              setSelected((matches.indexOf(choice) + step + matches.length) % matches.length)
              return
            }
            if (event.key === 'Tab' || (event.key === 'Enter' && !event.shiftKey && ('item' in choice || commandQuery(draft) !== choice.name))) {
              event.preventDefault()
              complete(choice)
              return
            }
            if (event.key === 'Escape') {
              event.preventDefault()
              setDismissed(true)
              return
            }
          }
          // Enter sends; Shift+Enter starts a new line.
          if (event.key === 'Enter' && !event.shiftKey) {
            event.preventDefault()
            onSend()
          }
        }}
      />
      <div className="flex flex-wrap items-center gap-1 px-2 pb-2 text-xs">
        <button type="button" aria-label="Add images" title="Add images" className={FOOTER_BUTTON} onClick={() => picker.current?.click()}>
          <Plus aria-hidden className="size-4" />
        </button>
        <input
          ref={picker}
          type="file"
          accept="image/*"
          multiple
          hidden
          onChange={(event) => {
            const files = Array.from(event.target.files ?? [])
            event.target.value = ''
            if (files.length > 0) onImages(files)
          }}
        />
        <button type="button" aria-label="Commands" title="Commands" className={FOOTER_BUTTON} onClick={startCommand}>
          <SquareSlash aria-hidden className="size-4" />
        </button>
        <ModelSwitcher chatId={chatId} model={model} onChange={(next) => void setChatModel(chatId, next)} />
        <EffortSwitcher chatId={chatId} model={model} effort={effort} onChange={(next) => void setChatEffort(chatId, next)} />
        <ContextChips chips={chips} onRemove={onRemoveChip} />
        <div className="ml-auto flex items-center gap-1.5">
          <ModeSwitcher mode={mode} onChange={(next) => void setChatMode(chatId, next)} />
          {running ? (
            <button type="button" aria-label="Stop" title="Stop (Esc)" disabled={stopping} className={SEND_BUTTON} onClick={() => stopTurn(chatId)}>
              <Square aria-hidden className="size-3 fill-current" />
            </button>
          ) : (
            <button type="submit" aria-label="Send" title="Send (Enter)" disabled={!draft.trim() && images.length === 0} className={SEND_BUTTON}>
              <ArrowUp aria-hidden className="size-4" strokeWidth={2.5} />
            </button>
          )}
        </div>
      </div>
    </form>
  )
}

const FOOTER_BUTTON = 'text-muted-foreground hover:text-foreground hover:bg-muted rounded p-1'
const SEND_BUTTON = 'flex size-7 items-center justify-center rounded-md bg-[var(--chat-mode)] text-white disabled:opacity-40'

const LOGIN_MESSAGE = (
  <>
    Claude Code isn't installed or isn't signed in. Run <code>claude /login</code> in the Terminal, then try again.
  </>
)

function CliStatus({ cli }: { cli: ClaudeCli | null }) {
  if (!cli) return null
  if (cli.status === 'missing') {
    return (
      <p role="alert" className="border-border bg-muted border-b px-4 py-2">
        {LOGIN_MESSAGE}
      </p>
    )
  }
  // The version itself is shown in Settings, beside the Chat defaults (Work Item 239); the Chat shows only the warning.
  if (!cli.outdated || cli.warningDismissed) return null
  return (
    <p role="status" className="border-border flex items-start gap-2 border-b px-4 py-1 text-xs">
      <span>
        This <code>claude</code> ({cli.version}) is older than the {cli.sdkVersion} this app was built for. Most
        things still work; run <code>claude update</code> to catch up.
      </span>
      {/* Closing it is per machine and per version, so it stays closed until another `claude` is installed (Work Item 110). */}
      <button
        type="button"
        aria-label="Dismiss the Claude Code version warning"
        title="Dismiss"
        className="hover:bg-muted text-muted-foreground ml-auto shrink-0 rounded px-1 leading-none"
        onClick={dismissCliWarning}
      >
        ✕
      </button>
    </p>
  )
}

/** Whether an entry sits on the timeline of Claude's replies and tool calls. */
function isStep(entry: ChatEntry | undefined): boolean {
  return entry?.kind === 'reply' || entry?.kind === 'tool'
}

/**
 * One point on the timeline: a dot, and a thin line down to the next point when `joined`.
 * `-bottom-3` carries the line across the list's gap to the next dot.
 */
function Step({ dot, joined, children }: { dot: string; joined: boolean; children: ReactNode }) {
  return (
    <div data-step className="relative pl-5">
      {joined && <span aria-hidden className="bg-border absolute top-4 -bottom-3 left-[3px] w-px" />}
      <span aria-hidden className={`absolute top-[0.5rem] left-0 size-[7px] rounded-full ${dot}`} />
      {children}
    </div>
  )
}

/**
 * `joined`: the next entry is on the timeline too, so a line runs down to it.
 * `pinned`: the message is stuck at the top while its replies scroll, so it is cut short and clicking it (`onJump`) goes back to it (Work Item 99).
 */
function Entry({ entry, joined = false, pinned = false, onJump }: { entry: ChatEntry; joined?: boolean; pinned?: boolean; onJump?: () => void }) {
  switch (entry.kind) {
    case 'user':
      // Sticky within its exchange: it stays at the top while the exchange is on screen, and the next exchange pushes it out.
      // `-top-4` undoes the list's padding, so the backdrop sits flush with the list's top edge.
      return (
        <div className={`bg-background sticky -top-4 z-10 -mx-4 px-4 py-2 ${pinned ? 'border-border border-b shadow-sm' : ''}`}>
          <div data-sent-message className={`bg-muted flex w-full flex-col items-start gap-2 rounded-xl ${pinned ? '' : 'px-3 py-2'}`}>
            {entry.images && !pinned && (
              <div className="flex flex-wrap gap-1">
                {entry.images.map((image, index) => (
                  <img key={index} src={imageUrl(image)} alt={`Image ${index + 1}`} className="border-border max-h-40 max-w-full rounded-md border" />
                ))}
              </div>
            )}
            {entry.text &&
              (pinned ? (
                <button type="button" title="Scroll to this message" className="hover:bg-accent line-clamp-3 w-full cursor-pointer rounded-xl px-3 py-2 text-left whitespace-pre-wrap" onClick={onJump}>
                  {entry.text}
                </button>
              ) : (
                <p className="whitespace-pre-wrap">{entry.text}</p>
              ))}
          </div>
        </div>
      )
    case 'reply':
      return (
        <Step dot="bg-foreground/50" joined={joined}>
          <div className="pm-markdown">
            <ReplyText>{entry.text}</ReplyText>
          </div>
        </Step>
      )
    case 'tool': {
      const dot = entry.output === undefined ? 'bg-muted-foreground animate-pulse' : entry.isError ? 'bg-red-500' : 'bg-green-500'
      return (
        <Step dot={dot} joined={joined}>
          <ToolCard entry={entry} />
        </Step>
      )
    }
    case 'turnEnd':
      if (entry.outcome === 'interrupted') return <p className="text-muted-foreground pl-5 text-xs">Stopped.{entry.message ? ` ${entry.message}` : ''}</p>
      if (entry.outcome === 'needsLogin') return <p role="alert">{LOGIN_MESSAGE}</p>
      return (
        <p role="alert" className="pl-5 text-xs text-red-600 dark:text-red-400">
          Claude stopped with an error{entry.message ? `: ${entry.message}` : '.'}
        </p>
      )
  }
}

/** The time, ticking once a second while `active`. */
function useNow(active: boolean): number {
  const [now, setNow] = useState(() => Date.now())
  useEffect(() => {
    if (!active) return
    setNow(Date.now())
    const timer = setInterval(() => setNow(Date.now()), 1000)
    return () => clearInterval(timer)
  }, [active])
  return now
}

/** A duration as m:ss. */
function clock(ms: number): string {
  const seconds = Math.max(0, Math.floor(ms / 1000))
  return `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, '0')}`
}

function activityLabel(activity: ChatActivity | undefined): string {
  switch (activity?.kind) {
    case 'thinking':
      return 'Thinking…'
    case 'writing':
      return 'Writing…'
    case 'tool':
      return `Running ${activity.tool}…`
    case 'api':
      return 'Waiting for the API…'
    default:
      return 'Claude is working…'
  }
}

/** The glyphs the working spinner turns through, out and back. */
const SPINNER = ['·', '✢', '✳', '✶', '✻', '✽', '✻', '✶', '✳', '✢']

/** A glyph that turns while Claude works. */
function Spinner() {
  const [frame, setFrame] = useState(0)
  useEffect(() => {
    const timer = setInterval(() => setFrame((n) => (n + 1) % SPINNER.length), 120)
    return () => clearInterval(timer)
  }, [])
  return (
    <span aria-hidden className="inline-block w-3 text-center text-[var(--chat-claude)]">
      {SPINNER[frame]}
    </span>
  )
}

/** What Claude is doing now and for how long the turn has run, as the Claude Code extension shows it (Work Item 102). */
function TurnStatus({ activity, waitingForUser, stopping, since }: { activity?: ChatActivity; waitingForUser: boolean; stopping: boolean; since?: number }) {
  const now = useNow(true)
  const label = stopping ? 'Stopping…' : waitingForUser ? 'Waiting for permission…' : activityLabel(activity)
  return (
    <div className="text-muted-foreground flex items-center gap-2 text-xs">
      <Spinner />
      <p role="status">
        {label}
        {since !== undefined && ` · ${clock(now - since)}`}
      </p>
    </div>
  )
}

/** A tool call's clock: ticking while it runs, then how long it took (Work Item 102). */
function ToolClock({ startedAt, endedAt, running }: { startedAt?: number; endedAt?: number; running: boolean }) {
  const now = useNow(running && startedAt !== undefined)
  if (running) return <span className="text-muted-foreground ml-auto shrink-0">running…{startedAt !== undefined && ` ${clock(now - startedAt)}`}</span>
  if (startedAt === undefined || endedAt === undefined || endedAt - startedAt < 1000) return null
  return <span className="text-muted-foreground ml-auto shrink-0">{clock(endedAt - startedAt)}</span>
}

/** Input keys naming the file a tool works on. */
const FILE_KEYS = ['file_path', 'notebook_path', 'path']

/** What a tool call is about, in a few words: the file, command or pattern it was given. */
function toolSummary(input: Record<string, unknown>): string {
  for (const key of [...FILE_KEYS, 'command', 'pattern', 'url', 'description']) {
    if (typeof input[key] === 'string') return input[key]
  }
  return ''
}

/** The file a tool call works on, if it names one. */
function toolFile(input: Record<string, unknown>): string | undefined {
  const key = FILE_KEYS.find((k) => typeof input[k] === 'string')
  return key ? (input[key] as string) : undefined
}

const fileName = (path: string) => path.split(/[\\/]/).pop() ?? path

/** The folder part of a path, without its trailing separator; empty for a bare file name. */
const folderName = (path: string) => path.slice(0, Math.max(0, path.length - fileName(path).length - 1))

/** Most lines of a tool's output that are checked for paths (a Glob can list thousands). */
const MAX_LINKED_LINES = 200

/**
 * The old against new of a Write or Edit (#44), v1's review of Claude's
 * changes; undefined for other tools. A Write's old text comes with its
 * result, so there's no diff until then, and 'unknown' when Claude Code didn't
 * keep it (a resumed Session, a very large file).
 */
function toolDiff(entry: Extract<ChatEntry, { kind: 'tool' }>): DiffRow[] | 'unknown' | undefined {
  const { name, input } = entry
  const text = (key: string) => (typeof input[key] === 'string' ? (input[key] as string) : '')
  if (name === 'Edit') return lineDiff(text('old_string'), text('new_string'))
  if (name === 'MultiEdit' && Array.isArray(input.edits)) {
    return (input.edits as { old_string?: string; new_string?: string }[]).flatMap((edit, i): DiffRow[] => [
      ...(i > 0 ? [{ kind: 'skipped' as const, count: 0 }] : []),
      ...lineDiff(edit.old_string ?? '', edit.new_string ?? ''),
    ])
  }
  if (name === 'Write') {
    if (entry.original !== undefined) return lineDiff(entry.original, text('content'))
    return entry.output === undefined ? undefined : 'unknown'
  }
  return undefined
}

/** Removed lines as `del`, added lines as `ins`, with long unchanged stretches folded. */
function Diff({ rows }: { rows: DiffRow[] }) {
  return (
    <div className="max-h-96 overflow-auto py-1 font-mono">
      {rows.map((row, i) => {
        if (row.kind === 'skipped') {
          return (
            <div key={i} className="text-muted-foreground px-2 select-none">
              {row.count > 0 ? `⋯ ${row.count} unchanged line${row.count === 1 ? '' : 's'}` : '⋯'}
            </div>
          )
        }
        const Line = row.kind === 'added' ? 'ins' : row.kind === 'removed' ? 'del' : 'span'
        const sign = row.kind === 'added' ? '+' : row.kind === 'removed' ? '-' : ' '
        const tint = row.kind === 'added' ? 'bg-green-500/15' : row.kind === 'removed' ? 'bg-red-500/15' : ''
        return (
          <div key={i} className={`flex px-2 whitespace-pre-wrap ${tint}`}>
            <span aria-hidden className="text-muted-foreground w-4 shrink-0 select-none">
              {sign}
            </span>
            <Line className="no-underline">{row.text}</Line>
          </div>
        )
      })}
    </div>
  )
}

/** A tool's output, with each line that is a file path linked. */
function ToolOutput({ output }: { output: string }) {
  const lines = output.split('\n')
  if (lines.length > MAX_LINKED_LINES || !lines.some((line) => looksLikePath(line.trim()))) return output
  return lines.map((line, i) => (
    <span key={i}>
      {looksLikePath(line.trim()) ? <FileLink path={line.trim()}>{line}</FileLink> : line}
      {i < lines.length - 1 && '\n'}
    </span>
  ))
}

/** One labelled part of an opened tool call, IN or OUT, as the extension lays them out. */
function ToolPart({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className="border-border flex border-t first:border-t-0">
      <span className="text-muted-foreground w-10 shrink-0 px-2 py-1.5 text-[10px] font-semibold tracking-wide select-none">{label}</span>
      <pre className="max-h-80 min-w-0 flex-1 overflow-auto py-1.5 pr-2 font-mono whitespace-pre-wrap">{children}</pre>
    </div>
  )
}

/**
 * A tool call on the timeline: its name, then its file as a link with the file's folder after it, or
 * its command; clicking the row opens its input and output. A Write or Edit always shows its diff.
 */
function ToolCard({ entry }: { entry: Extract<ChatEntry, { kind: 'tool' }> }) {
  const [open, setOpen] = useState(false)
  const file = toolFile(entry.input)
  const summary = toolSummary(entry.input)
  const diff = toolDiff(entry)
  const added = Array.isArray(diff) ? diff.filter((row) => row.kind === 'added').length : 0
  const removed = Array.isArray(diff) ? diff.filter((row) => row.kind === 'removed').length : 0
  const input = entry.name === 'Bash' && typeof entry.input.command === 'string' ? entry.input.command : JSON.stringify(entry.input, null, 2)
  return (
    <div role="group" aria-label={`${entry.name} ${file ? fileName(file) : summary}`.trim()} className="text-sm">
      <div
        className="flex min-w-0 cursor-pointer items-baseline gap-1.5 py-0.5"
        onClick={(event) => {
          // A click on the file's link opens the file, not the row.
          if (event.target instanceof Element && event.target.closest('a')) return
          setOpen(!open)
        }}
      >
        <button type="button" aria-expanded={open} className="flex min-w-0 items-baseline gap-1.5 text-left">
          <span className="shrink-0 font-medium">{entry.name}</span>
          {!file && <span className="text-muted-foreground truncate font-mono text-xs">{summary}</span>}
        </button>
        {file && (
          <>
            <span className="shrink-0" title={file}>
              <FileLink path={file} className="text-[var(--chat-link)] hover:underline">
                {fileName(file)}
              </FileLink>
            </span>
            {folderName(file) && (
              <span className="text-muted-foreground min-w-0 truncate text-xs" title={file}>
                {folderName(file)}
              </span>
            )}
          </>
        )}
        {(added > 0 || removed > 0) && (
          <span className="shrink-0 font-mono text-xs">
            <span className="text-green-600 dark:text-green-400">+{added}</span> <span className="text-red-600 dark:text-red-400">−{removed}</span>
          </span>
        )}
        <ToolClock startedAt={entry.startedAt} endedAt={entry.endedAt} running={entry.output === undefined} />
        {entry.isError && <span className="ml-auto shrink-0 text-xs text-red-600 dark:text-red-400">failed</span>}
      </div>
      {Array.isArray(diff) && (
        <div className="border-border mt-1 overflow-hidden rounded-md border text-xs">
          <Diff rows={diff} />
        </div>
      )}
      {diff === 'unknown' && <p className="text-muted-foreground text-xs">Claude Code didn’t keep the file’s earlier text, so there’s no diff.</p>}
      {open && (
        <div className="border-border bg-card mt-1 overflow-hidden rounded-md border text-xs">
          {!diff && <ToolPart label="IN">{input}</ToolPart>}
          {entry.output !== undefined && (
            <ToolPart label="OUT">
              <ToolOutput output={entry.output} />
            </ToolPart>
          )}
        </div>
      )}
    </div>
  )
}
