import type { ToolKind } from '@pm/chat-ui/chat/TimelineRows'
import { lineDiff, patchDiff, type DiffRow } from '../../../../shared/chatFiles'
import type { ChatEntry } from '../chatStore'

// What a tool call's row says. `ChatView.tsx`, the Agent SDK's view, has its own copy of some of this, which goes with it.

export type ToolEntry = Extract<ChatEntry, { kind: 'tool' }>

const KINDS: Record<string, ToolKind> = {
  Bash: 'command',
  Read: 'read',
  Write: 'edit',
  Edit: 'edit',
  MultiEdit: 'edit',
  NotebookEdit: 'edit',
  Glob: 'search',
  Grep: 'search',
  WebSearch: 'web',
  WebFetch: 'web',
  Agent: 'agent',
  Task: 'agent',
}
export const toolKind = (name: string): ToolKind => KINDS[name] ?? 'other'

/** Input keys naming the file a tool works on. */
const FILE_KEYS = ['file_path', 'notebook_path', 'path']

/**
 * What a tool call is about, in a few words: the file, command or pattern it was given. Unlike `ChatView.tsx`'s,
 * it knows `query`, which is all T3's web searches have.
 */
export function toolSummary(input: Record<string, unknown>): string {
  for (const key of [...FILE_KEYS, 'command', 'pattern', 'query', 'url', 'description']) {
    if (typeof input[key] === 'string') return input[key]
  }
  return ''
}

/** The file a tool call works on, if it names one. */
export function toolFile(input: Record<string, unknown>): string | undefined {
  const key = FILE_KEYS.find((k) => typeof input[k] === 'string')
  return key ? (input[key] as string) : undefined
}

export const fileName = (path: string) => path.split(/[\\/]/).pop() ?? path

/** The folder part of a path, without its trailing separator; empty for a bare file name. */
export const folderName = (path: string) => path.slice(0, Math.max(0, path.length - fileName(path).length - 1))

/** The change a Write or Edit made. It ends with a patch for its output; undefined until then, and when that isn't one. */
export function toolDiff({ name, input, output }: ToolEntry): DiffRow[] | undefined {
  if (toolKind(name) !== 'edit') return undefined
  // A Provider that gives the texts themselves can show the change before it is made.
  if (typeof input.old_string === 'string' && typeof input.new_string === 'string') return lineDiff(input.old_string, input.new_string)
  return output === undefined ? undefined : patchDiff(output)
}
