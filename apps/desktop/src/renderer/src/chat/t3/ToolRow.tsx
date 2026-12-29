import { ToolCallRow } from '@pm/chat-ui/chat/TimelineRows'
import type { ReactNode } from 'react'
import { looksLikePath, type DiffRow } from '../../../../shared/chatFiles'
import { FileLink } from '../fileLinks'
import { clock, useNow } from './clock'
import { fileName, folderName, toolDiff, toolFile, toolKind, toolSummary, type ToolEntry } from './toolCalls'

/** Most lines of a tool's output that are checked for paths (a Glob can list thousands). */
const MAX_LINKED_LINES = 200

/**
 * A tool call: its name, then its file as a link with the file's folder after it, or its command; clicking
 * the row opens its input and output. A Write or Edit always shows its diff. The app's own tools
 * (`open_in_app`, `draw_canvas`) are rows like any other.
 */
export function ToolRow({ entry }: { entry: ToolEntry }) {
  const file = toolFile(entry.input)
  const folder = file ? folderName(file) : ''
  const summary = toolSummary(entry.input)
  const diff = toolDiff(entry)
  const input = entry.name === 'Bash' && typeof entry.input.command === 'string' ? entry.input.command : JSON.stringify(entry.input, null, 2)
  const running = entry.output === undefined
  return (
    <ToolCallRow
      aria-label={`${entry.name} ${file ? fileName(file) : summary}`.trim()}
      kind={toolKind(entry.name)}
      name={entry.name}
      summary={file ? undefined : summary}
      status={running ? 'running' : entry.isError ? 'failed' : 'done'}
      beside={
        file && (
          <>
            <span className="text-sm" title={file}>
              <FileLink path={file} className="text-[var(--chat-link)] hover:underline">
                {fileName(file)}
              </FileLink>
            </span>
            {folder && (
              <span className="text-muted-foreground min-w-0 flex-1 truncate text-xs" title={file}>
                {folder}
              </span>
            )}
          </>
        )
      }
      trailing={
        <>
          {diff && <DiffCount rows={diff} />}
          <ToolClock startedAt={entry.startedAt} endedAt={entry.endedAt} running={running} />
        </>
      }
      details={
        <div className="border-border bg-card overflow-hidden rounded-md border text-xs">
          {!diff && <ToolPart label="IN">{input}</ToolPart>}
          {entry.output !== undefined && (
            <ToolPart label="OUT">
              <ToolOutput output={entry.output} />
            </ToolPart>
          )}
        </div>
      }
    >
      {diff && (
        <div className="border-border overflow-hidden rounded-md border text-xs">
          <Diff rows={diff} />
        </div>
      )}
    </ToolCallRow>
  )
}

function DiffCount({ rows }: { rows: DiffRow[] }) {
  const count = (kind: DiffRow['kind']) => rows.filter((row) => row.kind === kind).length
  const [added, removed] = [count('added'), count('removed')]
  if (added + removed === 0) return null
  return (
    <span className="font-mono">
      <span className="text-success-foreground">+{added}</span> <span className="text-destructive-foreground">−{removed}</span>
    </span>
  )
}

/** Removed lines as `del`, added lines as `ins`, with long unchanged stretches folded. */
function Diff({ rows }: { rows: DiffRow[] }) {
  return (
    <div className="max-h-96 overflow-auto py-1 font-mono">
      {rows.map((row, i) => {
        if (row.kind === 'skipped') {
          return (
            <div key={i} className="text-muted-foreground px-2 select-none">
              {`⋯ ${row.count} unchanged line${row.count === 1 ? '' : 's'}`}
            </div>
          )
        }
        const Line = row.kind === 'added' ? 'ins' : row.kind === 'removed' ? 'del' : 'span'
        const sign = row.kind === 'added' ? '+' : row.kind === 'removed' ? '-' : ' '
        const tint = row.kind === 'added' ? 'bg-success/15' : row.kind === 'removed' ? 'bg-destructive/15' : ''
        return (
          <div key={i} className={`flex px-2 whitespace-pre-wrap select-text ${tint}`}>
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

/** One labelled part of an opened tool call, IN or OUT. */
function ToolPart({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className="border-border flex border-t first:border-t-0">
      <span className="text-muted-foreground text-3xs w-10 shrink-0 px-2 py-1.5 font-semibold tracking-wide select-none">{label}</span>
      <pre className="max-h-80 min-w-0 flex-1 overflow-auto py-1.5 pr-2 font-mono whitespace-pre-wrap select-text">{children}</pre>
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

/** A tool call's clock: ticking while it runs, then how long it took, from a second up. */
function ToolClock({ startedAt, endedAt, running }: { startedAt?: number; endedAt?: number; running: boolean }) {
  const now = useNow(running && startedAt !== undefined)
  if (running) return <span>running…{startedAt !== undefined && ` ${clock(now - startedAt)}`}</span>
  if (startedAt === undefined || endedAt === undefined || endedAt - startedAt < 1000) return null
  return <span>{clock(endedAt - startedAt)}</span>
}
