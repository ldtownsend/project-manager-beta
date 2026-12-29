import { Button } from '@pm/chat-ui/ui/button'
import type { DockviewApi, IDockviewPanelProps } from 'dockview-react'
import { MessageCirclePlus } from 'lucide-react'
import { useEffect, useRef, useState, type DragEvent, type RefObject } from 'react'
import { CHAT_IMAGE_MAX_COUNT, type ChatImage, type PastSession } from '../../../../shared/api'
import { WORK_ITEM_DRAG_TYPE, type PanelParams } from '../../shell/items'
import { openNewChat, openPastSession } from '../../shell/tabs'
import { imageFiles, toChatImage } from '../chatImages'
import { answerApproval, answerQuestions, isEmptyChat, resumeSession, sendMessage, setChatBackend, setChatCwd, startChat, stopTurn, useChat } from '../chatStore'
import { useContextChips } from '../contextChips'
import { ChatFiles, ChatShell } from '../fileLinks'
import { ApprovalRequest } from './ApprovalRequest'
import { Composer, type Draft } from './Composer'
import { PastSessions } from './PastSessions'
import { Questions } from './Questions'
import { SetupPanel, useT3Setup } from './SetupPanel'
import { Timeline } from './Timeline'

const TITLE_LENGTH = 40

/** A Chat is named after its first message. */
const chatTitle = (text: string) => (text.length > TITLE_LENGTH ? `${text.slice(0, TITLE_LENGTH - 1)}…` : text)

/**
 * A Chat tab on the T3 backend (Work Item 270; ADR 0008), from `@pm/chat-ui`'s parts, on the same state
 * and `ChatEvent`s as the Agent SDK's `ChatView`, with the same names and roles for the tests to find.
 */
export function T3ChatView({ params, api, containerApi }: IDockviewPanelProps<PanelParams>) {
  const item = params.item?.kind === 'chat' ? params.item : undefined
  const chatId = item?.id ?? ''
  const cwd = item?.cwd ?? ''
  // Before any effect below or in a child asks the main process for anything (see setChatCwd).
  if (chatId && item?.sessionId) setChatBackend(chatId, 't3')
  if (chatId) setChatCwd(chatId, cwd)
  // A new Chat takes the Chat defaults from Settings; one carrying on a Session doesn't (Work Item 239).
  if (chatId) startChat(chatId, !item?.sessionId)
  const state = useChat(chatId)
  const { entries, running, approvals, questions, sessionId } = state
  const [text, setText] = useState('')
  const [images, setImages] = useState<ChatImage[]>([])
  const [notice, setNotice] = useState<string | null>(null)
  const section = useRef<HTMLElement>(null)
  const context = useContextChips(containerApi, chatId)
  useDropsForChat(containerApi, section)
  const { problem, checking, check } = useT3Setup()

  // A Chat restored with the layout, or opened from Past Sessions, carries on its Session.
  // One that couldn't be read for want of a usable T3 is read once there is one, unless more has been said since.
  const resumeId = item?.sessionId
  const hadProblem = useRef(false)
  const neverRead = entries.length > 0 && entries.every((entry) => entry.kind === 'turnEnd')
  useEffect(() => {
    if (problem) {
      hadProblem.current = true
      return
    }
    const again = hadProblem.current && neverRead
    hadProblem.current = false
    if (!resumeId || !(again || isEmptyChat(chatId))) return
    void resumeSession(chatId, { id: resumeId, backend: 't3' }).then((status) => {
      if (status === 'inUse') setNotice('This Session is open in another Chat, so it starts afresh here.')
    })
  }, [chatId, resumeId, problem])

  // Remember the Session in the tab's saved params, so it can be resumed after a restart.
  useEffect(() => {
    if (item && sessionId && item.sessionId !== sessionId) api.updateParameters({ item: { ...item, sessionId, backend: 't3' } })
  }, [api, item, sessionId])

  // A resumed Chat takes its title from its first message, as a new one does.
  const firstPrompt = entries.find((entry) => entry.kind === 'user')?.text
  useEffect(() => {
    if (firstPrompt && api.title === 'Chat') api.setTitle(chatTitle(firstPrompt))
  }, [api, firstPrompt])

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

  const draft: Draft = {
    text,
    setText,
    images,
    addImages: (files) => void addImages(files),
    removeImage: (index) => setImages((now) => now.filter((_, i) => i !== index)),
    chips: context.chips,
    addChip: context.add,
    removeChip: context.remove,
  }

  function send() {
    const message = text.trim()
    if ((!message && images.length === 0) || running) return
    if (firstPrompt === undefined) api.setTitle(chatTitle(message || 'Image'))
    setText('')
    setImages([])
    setNotice(null)
    sendMessage(chatId, message, context.take(), images)
  }

  async function openSession(session: PastSession) {
    // An empty Chat takes the Session itself; otherwise, or when another Chat has it or it is on another backend, it opens in a tab of its own.
    if (isEmptyChat(chatId) && (await resumeSession(chatId, session)) === 'resumed') api.setTitle(chatTitle(session.title))
    else openPastSession(containerApi, session, item?.cwd)
  }

  function drop(event: DragEvent) {
    const dropped = imageFiles(event.dataTransfer)
    const path = event.dataTransfer.getData(WORK_ITEM_DRAG_TYPE)
    if (dropped.length === 0 && !path) return
    event.preventDefault()
    if (dropped.length > 0) void addImages(dropped)
    else context.add({ kind: 'workItem', path })
  }

  return (
    <ChatShell value={containerApi}>
      <ChatFiles cwd={cwd} backend="t3">
        <section
          ref={section}
          aria-label="Chat"
          className="flex h-full flex-col"
          onKeyDown={(event) => {
            // Escape stops the turn, like Stop, from anywhere in the Chat (Work Item 103), but not from a popup of it
            // elsewhere in the page, nor when a list that handled it first has closed instead.
            if (event.key !== 'Escape' || event.defaultPrevented || event.nativeEvent.isComposing) return
            if (!running || !event.currentTarget.contains(event.target as Node)) return
            event.preventDefault()
            stopTurn(chatId)
          }}
          onDragOver={(event) => {
            const { types } = event.dataTransfer
            if (!types.includes('Files') && !types.includes(WORK_ITEM_DRAG_TYPE)) return
            event.preventDefault()
            event.dataTransfer.dropEffect = types.includes('Files') ? 'copy' : 'move'
          }}
          onDrop={drop}
        >
          <header className="border-border flex items-center gap-1 border-b py-1 pr-2 pl-4">
            <h2 className={`min-w-0 truncate text-sm font-medium ${firstPrompt === undefined ? 'text-muted-foreground' : ''}`}>{firstPrompt === undefined ? 'New chat' : chatTitle(firstPrompt)}</h2>
            <div className="ml-auto flex items-center gap-0.5">
              <PastSessions chatId={chatId} onOpen={(session) => void openSession(session)} />
              <Button size="icon-xs" variant="ghost-muted" aria-label="New session" title="New session" onClick={() => openNewChat(containerApi, item?.cwd)}>
                <MessageCirclePlus aria-hidden />
              </Button>
            </div>
          </header>
          <Timeline state={state} notice={notice} />
          {approvals[0] ? (
            // Claude waits on one answer at a time; the composer comes back once every request is answered.
            <ApprovalRequest key={approvals[0].requestId} api={api} approval={approvals[0]} onAnswer={(decision) => answerApproval(chatId, approvals[0]!.requestId, decision)} />
          ) : questions[0] ? (
            <Questions
              key={questions[0].requestId}
              api={api}
              questions={questions[0].questions}
              stopping={state.stopping}
              onAnswer={(answers) => answerQuestions(chatId, questions[0]!.requestId, answers)}
              onStop={() => stopTurn(chatId)}
            />
          ) : problem ? (
            <SetupPanel api={api} problem={problem} checking={checking} onCheck={check} />
          ) : (
            <Composer api={api} chatId={chatId} state={state} draft={draft} onSend={send} />
          )}
        </section>
      </ChatFiles>
    </ChatShell>
  )
}

/** A Work Item dragged over the Chat is for a Context chip, and an image file for the message, not for the tab area to open (#45). */
function useDropsForChat(containerApi: DockviewApi, section: RefObject<HTMLElement | null>) {
  useEffect(() => {
    const listener = containerApi.onWillShowOverlay((event) => {
      const native = event.nativeEvent
      const overChat = native.target instanceof Node && section.current?.contains(native.target)
      const types = 'dataTransfer' in native ? native.dataTransfer?.types : undefined
      if (overChat && (types?.includes(WORK_ITEM_DRAG_TYPE) || types?.includes('Files'))) event.preventDefault()
    })
    return () => listener.dispose()
  }, [containerApi, section])
}
