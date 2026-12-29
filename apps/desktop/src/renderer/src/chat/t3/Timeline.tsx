import { PlanCard } from '@pm/chat-ui/chat/PlanCard'
import { AssistantMessageRow, UserMessageRow } from '@pm/chat-ui/chat/TimelineRows'
import { ScrollToEndButton } from '@pm/chat-ui/chat/TimelineOverlays'
import { TimelineSystemDivider } from '@pm/chat-ui/chat/TimelineSystemDivider'
import { Spinner } from '@pm/chat-ui/ui/spinner'
import { CircleAlert, CircleStop } from 'lucide-react'
import { useEffect, useRef, useState } from 'react'
import type { ChatActivity } from '../../../../shared/api'
import { CHAT_NOT_SET_UP } from '../../../../shared/t3'
import { imageUrl } from '../chatImages'
import type { ChatEntry, ChatState } from '../chatStore'
import { ReplyText } from '../fileLinks'
import { clock, useNow } from './clock'
import { ToolRow } from './ToolRow'

/** The message list's padding (`p-4`), which an exchange's offset includes. */
const LIST_PADDING = 16
/** How near its end the list counts as at it, and so follows what comes. */
const END_SLACK = 24

interface Exchange {
  start: number
  items: { index: number; entry: ChatEntry }[]
}

/** The transcript as exchanges: each sent message with the replies to it; anything before the first message is one more. */
function exchanges(entries: ChatEntry[]): Exchange[] {
  const groups: Exchange[] = []
  entries.forEach((entry, index) => {
    if (entry.kind === 'user' || groups.length === 0) groups.push({ start: index, items: [] })
    groups[groups.length - 1]!.items.push({ index, entry })
  })
  // Claude Code hands its plan over with a tool call, which would only say the plan's card again.
  return groups.map(({ start, items }) => {
    const planned = items.some(({ entry }) => entry.kind === 'reply' && entry.plan)
    return { start, items: planned ? items.filter(({ entry }) => entry.kind !== 'tool' || entry.name !== 'ExitPlanMode') : items }
  })
}

/**
 * What was said and done in the Chat, all of it in the page rather than only the part on screen. It
 * follows a reply as it comes, unless the user has scrolled away from its end.
 */
export function Timeline({ state, notice }: { state: ChatState; notice: string | null }) {
  const { entries, approvals, questions, running, stopping, activity, turnStartedAt } = state
  const list = useRef<HTMLDivElement>(null)
  const following = useRef(true)
  const [atEnd, setAtEnd] = useState(true)
  /** The exchange whose sent message is pinned at the top of the list while its replies scroll. */
  const [pinned, setPinned] = useState<number | null>(null)

  /** Reads where the list is scrolled to. The last exchange whose top has scrolled away while some of it is still on screen has its message stuck at the top. */
  function look() {
    const box = list.current
    if (!box) return
    let stuck: number | null = null
    for (const group of box.querySelectorAll<HTMLElement>('[data-exchange]')) {
      const top = group.offsetTop - LIST_PADDING
      if (top < box.scrollTop && top + group.offsetHeight > box.scrollTop) stuck = Number(group.dataset.exchange)
    }
    setPinned(stuck)
    setAtEnd(box.scrollHeight - box.scrollTop - box.clientHeight <= END_SLACK)
  }

  // Only the list scrolls: `scrollIntoView` would also scroll every ancestor, and a Chat in a hidden tab once dragged the whole window down.
  function toEnd() {
    const box = list.current
    if (!box) return
    following.current = true
    box.scrollTop = box.scrollHeight
    look()
  }

  // A message just sent is followed, wherever the list was.
  const sent = entries.filter((entry) => entry.kind === 'user').length
  useEffect(() => {
    following.current = true
  }, [sent])

  useEffect(() => {
    if (following.current) toEnd()
    else look()
  }, [entries, approvals, questions])

  /** Scrolls the list back to where an exchange's message was sent. */
  function jumpTo(start: number) {
    const box = list.current
    const group = box?.querySelector<HTMLElement>(`[data-exchange="${start}"]`)
    if (box && group) box.scrollTop = Math.max(0, group.offsetTop - LIST_PADDING)
  }

  return (
    <div className="relative flex min-h-0 flex-1 flex-col">
      <div
        ref={list}
        data-messages
        className="relative min-h-0 flex-1 overflow-auto p-4"
        onScroll={() => {
          const box = list.current
          if (box) following.current = box.scrollHeight - box.scrollTop - box.clientHeight <= END_SLACK
          look()
        }}
      >
        {/* Not positioned: an exchange's offset is from the list. */}
        <div className="chat-content-lane min-h-full space-y-3">
          {notice && <p className="text-muted-foreground text-xs">{notice}</p>}
          {entries.length === 0 && !notice && !running && <Welcome />}
          {exchanges(entries).map(({ start, items }) => (
            <div key={start} data-exchange={start} className="space-y-1.5">
              {items.map(({ index, entry }) => (
                <Row key={index} entry={entry} whole={!running || index < entries.length - 1} pinned={pinned === start} onJump={() => jumpTo(start)} />
              ))}
            </div>
          ))}
          {running && <TurnStatus activity={activity} waitingFor={approvals.length > 0 ? 'permission' : questions.length > 0 ? 'your answer' : undefined} stopping={stopping} since={turnStartedAt} />}
        </div>
      </div>
      {!atEnd && <ScrollToEndButton bottom={4} summary={null} onScrollToEnd={toEnd} />}
    </div>
  )
}

/** An empty Chat's greeting, in the middle of the list. */
function Welcome() {
  return (
    <div className="flex h-[60vh] max-h-full flex-col items-center justify-center gap-2 px-6 text-center">
      <p className="text-xl font-semibold">Claude Code</p>
      <p className="text-muted-foreground max-w-72 text-sm">What to do first? Ask about this Workspace, or we can start on a change.</p>
    </div>
  )
}

function ReplyMarkdown({ children }: { children: string }) {
  return (
    <div className="pm-markdown [&_a]:text-[var(--chat-link)]!">
      <ReplyText>{children}</ReplyText>
    </div>
  )
}

/** One entry. `whole`: nothing more is coming to it. `pinned`: the message is stuck at the top while its replies scroll, so clicking it goes back to it. */
function Row({ entry, whole, pinned, onJump }: { entry: ChatEntry; whole: boolean; pinned: boolean; onJump: () => void }) {
  switch (entry.kind) {
    case 'user':
      // Sticky within its exchange: the next exchange pushes it out. `-top-4` undoes the list's padding, so the backdrop sits flush with the list's top edge.
      return (
        <div className={`bg-background sticky -top-4 z-10 -mx-4 px-4 py-2 ${pinned ? 'border-border border-b' : ''}`}>
          <UserMessageRow
            data-sent-message
            text={entry.text}
            pinned={pinned}
            onJump={onJump}
            images={
              entry.images && (
                <div className="flex flex-wrap gap-1">
                  {entry.images.map((image, index) => (
                    <img key={index} src={imageUrl(image)} alt={`Image ${index + 1}`} className="border-border max-h-40 max-w-full rounded-lg border" />
                  ))}
                </div>
              )
            }
          />
        </div>
      )
    case 'reply':
      return (
        <div data-step>
          {entry.plan ? (
            <PlanCard markdown={entry.text} renderMarkdown={(text) => <ReplyMarkdown>{text}</ReplyMarkdown>} />
          ) : (
            <AssistantMessageRow copyText={whole ? entry.text : undefined}>
              <ReplyMarkdown>{entry.text}</ReplyMarkdown>
            </AssistantMessageRow>
          )}
        </div>
      )
    case 'tool':
      return (
        <div data-step>
          <ToolRow entry={entry} />
        </div>
      )
    case 'turnEnd':
      if (entry.outcome === 'interrupted') return <TimelineSystemDivider icon={CircleStop} label="Stopped." detail={entry.message && <span>{entry.message}</span>} />
      if (entry.outcome === 'needsLogin') return <TimelineSystemDivider icon={CircleAlert} label="Claude Code wasn’t ready." />
      // The Session a Chat carries on couldn't be read, or a message couldn't go. The setup panel says why (`SetupPanel`).
      if (entry.message?.endsWith(CHAT_NOT_SET_UP)) return <TimelineSystemDivider icon={CircleAlert} label={entry.message?.startsWith("The Session couldn't be read") ? 'Nothing could run the Chat.' : 'The message wasn’t sent.'} />
      return (
        <div role="alert">
          <TimelineSystemDivider icon={CircleAlert} tone="danger" label={entry.message ? 'Claude stopped with an error:' : 'Claude stopped with an error.'} detail={entry.message && <span>{entry.message}</span>} />
        </div>
      )
  }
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

/** What Claude is doing now and for how long the turn has run. */
function TurnStatus({ activity, waitingFor, stopping, since }: { activity?: ChatActivity; waitingFor?: 'permission' | 'your answer'; stopping: boolean; since?: number }) {
  const now = useNow(true)
  const label = stopping ? 'Stopping…' : waitingFor ? `Waiting for ${waitingFor}…` : activityLabel(activity)
  return (
    <div className="text-muted-foreground flex items-center gap-2 px-1.5 text-xs">
      <Spinner size="sm" role={undefined} aria-label={undefined} aria-hidden />
      <p role="status" className="tabular-nums">
        {label}
        {since !== undefined && ` · ${clock(now - since)}`}
      </p>
    </div>
  )
}
