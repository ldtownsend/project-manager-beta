import { z } from 'zod'
import type { ChatActivity, ChatEvent } from '../../shared/api'
import { withoutContextChips } from '../contextChips'
import { offeredDecisions, T3_DECISIONS, type T3Answer } from './t3Approvals'
import { modelSelectionSchema } from './t3Models'

/** A T3 thread's own record. */
const threadSchema = z.object({ projectId: z.string(), modelSelection: modelSelectionSchema, runtimeMode: z.string(), interactionMode: z.string() })
export type T3Thread = z.infer<typeof threadSchema>

/** A T3 run: one turn. */
const runSchema = z.object({ id: z.string(), userMessageId: z.string(), status: z.string(), restartContinuationOfRunId: z.string().optional() })
export type T3Run = z.infer<typeof runSchema>

const attachmentSchema = z.object({ type: z.string(), id: z.string(), mimeType: z.string() })
export type T3Attachment = z.infer<typeof attachmentSchema>

const messageSchema = z.object({ id: z.string(), role: z.string(), text: z.string(), streaming: z.boolean() })
const requestSchema = z.object({ id: z.string(), status: z.string(), decision: z.string().optional() })
/** A question of Claude's. TODO(Feature 261): what only other Providers set, such as an option's `value`, `allowCustomAnswer` and `required`. */
const questionSchema = z.object({
  id: z.string(),
  header: z.string(),
  question: z.string(),
  options: z.array(z.object({ label: z.string(), description: z.string(), preview: z.string().optional() })),
  multiSelect: z.boolean().default(false),
})
/** Every field the Chat uses of any kind of turn item; which are there goes by `type`. */
const itemSchema = z.object({
  id: z.string(),
  type: z.string(),
  status: z.string(),
  runId: z.string().nullish(),
  nativeItemRef: z.object({ nativeId: z.string().nullish() }).nullish(),
  title: z.string().nullish(),
  createdBy: z.string().optional(),
  messageId: z.string().optional(),
  text: z.string().optional(),
  streaming: z.boolean().optional(),
  attachments: z.array(attachmentSchema).optional(),
  planId: z.string().optional(),
  markdown: z.string().optional(),
  toolName: z.string().nullish(),
  input: z.unknown().optional(),
  output: z.unknown().optional(),
  outputOmitted: z.boolean().optional(),
  description: z.string().optional(),
  fileName: z.string().optional(),
  operation: z.string().nullish(),
  diffStr: z.string().optional(),
  pattern: z.string().optional(),
  patterns: z.array(z.string()).optional(),
  results: z.array(z.unknown()).optional(),
  prompt: z.string().optional(),
  result: z.string().nullish(),
  requestId: z.string().optional(),
  reason: z.string().optional(),
  options: z.array(z.object({ decision: z.string() })).optional(),
  questions: z.array(questionSchema).optional(),
  failure: z.object({ message: z.string() }).optional(),
  retry: z.unknown().optional(),
})
export type T3TurnItem = z.infer<typeof itemSchema>

const snapshotSchema = z.object({
  kind: z.literal('snapshot'),
  projection: z.object({
    thread: threadSchema,
    runs: z.array(runSchema),
    runtimeRequests: z.array(requestSchema),
    visibleTurnItems: z.array(z.object({ item: itemSchema })),
  }),
})
const deltaSchema = z.object({
  kind: z.literal('text-delta'),
  target: z.string(),
  id: z.string(),
  mirrorItemId: z.string().optional(),
  offset: z.number(),
  chunk: z.string(),
  done: z.boolean().optional(),
})
const eventSchema = z.object({ kind: z.literal('event'), event: z.object({ type: z.string(), payload: z.unknown().optional() }) })

/** What an item of a thread's stream comes to. */
export type ThreadNews =
  /** Something for the Chat to show as it is. */
  | { kind: 'event'; event: ChatEvent }
  /** A message sent from elsewhere, or in the transcript so far; its images are still to be fetched. */
  | { kind: 'prompt'; text: string; attachments: T3Attachment[] }
  /** A tool ended; T3 may have kept its output back, to be asked for. */
  | { kind: 'toolEnd'; item: T3TurnItem }
  /** A run started, or changed status. `failure` is what went wrong in it, once known; `denied`, that the user stopped it by a Deny and stop, which T3 tells as a failure. */
  | { kind: 'run'; run: T3Run; failure?: string; denied?: boolean }
  /** One of the app's own tools waits for an approval, which the app gives itself. */
  | { kind: 'ownTool'; requestId: string }
  | { kind: 'thread'; thread: T3Thread }

const TOOL_ITEMS = ['dynamic_tool', 'command_execution', 'file_change', 'file_search', 'web_search', 'subagent']
const ENDED = ['completed', 'failed', 'cancelled', 'interrupted']

/**
 * Reads one T3 thread's stream (`orchestration.subscribeThread` with text deltas) as Chat events.
 *
 * T3 tells a reply twice: as a message, and as the turn item that mirrors it (Claude), or as the turn
 * item alone (Codex). Each reply's text is kept once, under its message's id, and only what is new in
 * it is passed on, so it shows once however it is told. It remembers what it passed on, so the
 * snapshot that starts the next subscription after a dropped connection only gives what was missed.
 * `isOwnTool` tells the app's own tools, by the name Claude calls them, which never show an approval.
 */
export function createThreadReader(isOwnTool: (toolName: string) => boolean = () => false) {
  /** The user's messages this Chat sent, which it shows already. */
  const own = new Set<string>()
  const prompts = new Set<string>()
  /** Each reply's text so far. */
  const texts = new Map<string, string>()
  /** The reply each turn item mirrors. */
  const mirrors = new Map<string, string>()
  /** The replies that are proposed plans, which the Chat shows as cards. */
  const plans = new Set<string>()
  /** `toolName` is the name the tool is called by, when T3 gives it; `name` may be only its title. */
  const tools = new Map<string, { name: string; toolName?: string; input: Record<string, unknown>; ended: boolean }>()
  /** The tool items by the Provider's own id, which its approval requests carry too. */
  const toolsByNativeId = new Map<string, string>()
  /** The approvals and answers wanted, by request: T3 tells of each twice too, as a request and as a turn item, in either order. */
  const requests = new Map<string, { status?: string; decision?: string; item?: T3TurnItem; asked?: boolean; own?: boolean }>()
  const failures = new Map<string, string>()
  let activity: string | undefined

  const show = (event: ChatEvent): ThreadNews => ({ kind: 'event', event })

  function doing(next: ChatActivity): ThreadNews[] {
    const key = JSON.stringify(next)
    if (key === activity) return []
    activity = key
    return [show({ type: 'activity', activity: next })]
  }

  /** A reply's whole text as it is now: passes on what it gained. What was shown can't be taken back, so a rewrite only adds what is longer. */
  function reply(id: string, text: string, streaming: boolean): ThreadNews[] {
    const before = texts.get(id)
    texts.set(id, text)
    const added = text.slice(before?.length ?? 0)
    if (before !== undefined && !added) return streaming ? [] : doing({ kind: 'api' })
    return [...doing({ kind: 'writing' }), ...(added ? [show({ type: 'text', text: added, ...(plans.has(id) ? { plan: true } : {}) })] : []), ...(streaming ? [] : doing({ kind: 'api' }))]
  }

  function delta({ target, id, mirrorItemId, offset, chunk, done }: z.infer<typeof deltaSchema>): ThreadNews[] {
    const key = target === 'turn-item' ? mirrors.get(id) : id
    const before = key === undefined ? undefined : texts.get(key)
    // Reasoning, or something the Chat doesn't show.
    if (key === undefined || before === undefined) return []
    if (mirrorItemId) mirrors.set(mirrorItemId, key)
    // Something before it is missing: the reply waits for its next whole text rather than show a hole.
    if (offset > before.length) return []
    // The mirror's delta, after the message's, brings nothing new.
    if (offset + chunk.length <= before.length) return done ? doing({ kind: 'api' }) : []
    return reply(key, before.slice(0, offset) + chunk, !done)
  }

  /** Tells of an approval wanted, or of questions asked, and of when they are over. */
  function asking(requestId: string): ThreadNews[] {
    const request = requests.get(requestId)
    if (!request) return []
    if (request.status !== undefined && request.status !== 'pending') {
      if (!request.asked) return []
      request.asked = false
      if (request.own) return []
      return [show({ type: 'permissionSettled', requestId })]
    }
    if (request.asked || !request.item || request.status === undefined) return []
    request.asked = true
    const { nativeItemRef, prompt, reason, options, questions } = request.item
    if (request.item.type === 'user_input_request') return [show({ type: 'questionRequest', requestId, questions: questions ?? [] })]
    const tool = tools.get(toolsByNativeId.get(nativeItemRef?.nativeId ?? '') ?? '')
    // By the name the call is made by, never by the prompt or a title: the prompt is the command, whatever it says, when Bash asks.
    // And only when Allow once is among the answers offered: the app never gives one the request doesn't.
    if (tool?.toolName && isOwnTool(tool.toolName) && offeredDecisions(options).includes('allowOnce')) {
      request.own = true
      return [{ kind: 'ownTool', requestId }]
    }
    return [
      show({
        type: 'permissionRequest',
        requestId,
        toolName: tool?.name ?? 'Tool',
        input: tool?.input ?? (prompt ? { command: prompt } : {}),
        title: `Claude wants to ${wanted(tool, prompt)}`,
        ...(reason ? { description: reason } : typeof tool?.input.description === 'string' ? { description: tool.input.description } : {}),
        canAlwaysAllow: false,
        decisions: offeredDecisions(options),
      }),
    ]
  }

  function turnItem(item: T3TurnItem): ThreadNews[] {
    if (item.type === 'user_message') {
      if (!item.messageId || own.has(item.messageId) || prompts.has(item.messageId)) return []
      prompts.add(item.messageId)
      // An agent's or T3's own message to the agent, such as a background command ending.
      if (item.createdBy !== 'user') return []
      return [{ kind: 'prompt', text: withoutContextChips(item.text ?? ''), attachments: item.attachments ?? [] }]
    }
    if (item.type === 'assistant_message' && item.messageId) {
      mirrors.set(item.id, item.messageId)
      // Claude Code answers so when it's signed out, and the run then counts as completed.
      if (item.runId && /^Not logged in\b[^\n]*\/login$/.test(item.text ?? '')) failures.set(item.runId, item.text!)
      return reply(item.messageId, item.text ?? '', item.streaming === true)
    }
    if (item.type === 'proposed_plan' && item.planId) {
      mirrors.set(item.id, item.planId)
      plans.add(item.planId)
      return reply(item.planId, item.markdown ?? '', item.streaming === true)
    }
    if (item.type === 'reasoning') return item.streaming ? doing({ kind: 'thinking' }) : []
    if ((item.type === 'approval_request' || item.type === 'user_input_request') && item.requestId) {
      requests.set(item.requestId, { ...requests.get(item.requestId), item })
      return asking(item.requestId)
    }
    if (item.type === 'error') {
      if (item.runId && item.failure && item.status === 'failed') failures.set(item.runId, item.failure.message)
      return []
    }
    if (!TOOL_ITEMS.includes(item.type)) return []
    const news: ThreadNews[] = []
    let tool = tools.get(item.id)
    if (!tool) {
      tool = { ...toolCall(item), ...(item.toolName ? { toolName: item.toolName } : {}), ended: false }
      tools.set(item.id, tool)
      if (item.nativeItemRef?.nativeId) toolsByNativeId.set(item.nativeItemRef.nativeId, item.id)
      news.push(show({ type: 'toolUse', id: item.id, name: tool.name, input: tool.input }), ...doing({ kind: 'tool', tool: tool.name }))
    }
    if (!tool.ended && ENDED.includes(item.status)) {
      tool.ended = true
      news.push({ kind: 'toolEnd', item }, ...doing({ kind: 'api' }))
    }
    return news
  }

  function run(each: T3Run): ThreadNews {
    // The Chat shows a turn's start by itself, so what the last turn ended on doesn't count as shown.
    activity = undefined
    const denied = [...requests.values()].some(({ decision, item }) => decision === T3_DECISIONS.denyAndStop && item?.runId === each.id)
    return { kind: 'run', run: each, ...(denied ? { denied } : {}), ...(failures.has(each.id) ? { failure: failures.get(each.id) } : {}) }
  }

  function request({ id, status, decision }: z.infer<typeof requestSchema>): ThreadNews[] {
    requests.set(id, { ...requests.get(id), status, decision })
    return asking(id)
  }

  return {
    /** Says the Chat is sending this message, so it isn't told of it. */
    sending: (messageId: string) => void own.add(messageId),
    /** Says a tool's end couldn't be told, so the next snapshot tells it again. */
    toolEndMissed(itemId: string) {
      const tool = tools.get(itemId)
      if (tool) tool.ended = false
    },
    /** What a request the Chat was told of still waits for: one of `decisions`, or answers to `questionIds`. Undefined once it is over. */
    waiting(requestId: string): { decisions: T3Answer[]; questionIds: string[] } | undefined {
      const { status, item, asked, own } = requests.get(requestId) ?? {}
      if (!item || !asked || own || status !== 'pending') return undefined
      return item.type === 'user_input_request' ? { decisions: [], questionIds: (item.questions ?? []).map(({ id }) => id) } : { decisions: offeredDecisions(item.options), questionIds: [] }
    },
    /** Says an answer didn't reach T3, so the next snapshot tells of the request again. */
    answerMissed(requestId: string) {
      const request = requests.get(requestId)
      if (request) request.asked = false
    },
    /** Tells of a request again now, unless it is over. */
    askAgain(requestId: string): ThreadNews[] {
      this.answerMissed(requestId)
      return asking(requestId)
    },
    /** Reads the stream's next item. A kind it doesn't know brings nothing, as in T3's own clients. */
    read(item: unknown): ThreadNews[] {
      const kind = (item as { kind?: unknown } | null)?.kind
      if (kind === 'snapshot') {
        const { thread, runtimeRequests, visibleTurnItems, runs } = snapshotSchema.parse(item).projection
        const items = visibleTurnItems.map((each) => each.item)
        // Each run right after its last item, so a turn ends before the next one's news.
        const ends = (at: number) => runs.filter((each) => items.findLastIndex(({ runId }) => runId === each.id) === at).map(run)
        return [{ kind: 'thread', thread }, ...runtimeRequests.flatMap(request), ...items.flatMap((each, at) => [...turnItem(each), ...ends(at)]), ...ends(-1)]
      }
      if (kind === 'text-delta') return delta(deltaSchema.parse(item))
      if (kind !== 'event') return []
      const { type, payload } = eventSchema.parse(item).event
      if (type === 'message.updated') {
        const message = messageSchema.parse(payload)
        return message.role === 'assistant' ? reply(message.id, message.text, message.streaming) : []
      }
      if (type === 'turn-item.updated') return turnItem(itemSchema.parse(payload))
      if (type === 'runtime-request.updated') return request(requestSchema.parse(payload))
      if (type === 'run.created' || type === 'run.updated') return [run(runSchema.parse(payload))]
      if (/^thread\.(created|model-selection-updated|runtime-mode-updated|interaction-mode-updated)$/.test(type)) return [{ kind: 'thread', thread: threadSchema.parse(payload) }]
      return []
    },
  }
}

/** A tool item as the Chat's cards know Claude Code's tools: T3 keeps some calls only as what they did. */
function toolCall(item: T3TurnItem): { name: string; input: Record<string, unknown> } {
  switch (item.type) {
    case 'command_execution':
      return { name: 'Bash', input: { command: String(item.input ?? ''), ...(item.description ? { description: item.description } : {}) } }
    case 'file_change':
      // T3 knows an Edit from its start, and whether a Write makes or replaces a file only from its end.
      return { name: item.operation === 'edit' ? 'Edit' : 'Write', input: { file_path: item.fileName ?? '' } }
    case 'file_search':
      return { name: 'Grep', input: { pattern: item.pattern ?? '' } }
    case 'web_search':
      return { name: 'WebSearch', input: { query: (item.patterns ?? []).join(', ') } }
    case 'subagent':
      return { name: 'Agent', input: { ...(item.title ? { description: item.title } : {}), prompt: item.prompt ?? '' } }
    default:
      return { name: item.toolName ?? item.title ?? 'Tool', input: isRecord(item.input) ? item.input : item.input === undefined ? {} : { input: item.input } }
  }
}

/** What a tool gave back, from its item in full. */
export function toolOutput(item: T3TurnItem): string {
  if (item.type === 'file_change') return item.diffStr ?? ''
  if (item.type === 'subagent') return item.result ?? ''
  return outputText(item.type === 'file_search' || item.type === 'web_search' ? item.results : item.output)
}

function outputText(value: unknown): string {
  if (value === undefined || value === null) return ''
  if (typeof value === 'string') return value
  if (isRecord(value) && Array.isArray(value.content)) return outputText(value.content)
  if (Array.isArray(value) && value.length > 0 && value.every((block) => isRecord(block) && typeof block.type === 'string')) {
    return value.map((block: Record<string, unknown>) => (block.type === 'text' && typeof block.text === 'string' ? block.text : `[${String(block.type)}]`)).join('\n')
  }
  return JSON.stringify(value, null, 2)
}

/** What an approval is for, after "Claude wants to". */
function wanted(tool: { name: string; input: Record<string, unknown> } | undefined, prompt: string | undefined): string {
  if (tool?.name === 'Bash') return `run ${String(tool.input.command)}`
  if (tool && typeof tool.input.file_path === 'string') return `use ${tool.name} on ${tool.input.file_path}`
  if (tool) return `use ${tool.name}`
  return prompt ? `run ${prompt}` : 'use a tool'
}

/** The turn item T3 gives in full (`orchestration.getTurnItem`); null when it's gone. */
export const turnItemResultSchema = z.object({ item: itemSchema.nullable() })

const isRecord = (value: unknown): value is Record<string, unknown> => typeof value === 'object' && value !== null && !Array.isArray(value)
