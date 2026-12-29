import { useEffect, useRef, useState } from 'react'
import type { SearchFile, SearchResults } from '../../../shared/api'
import { isSearchable, SEARCH_MIN_QUERY_LENGTH, type SearchMatch } from '../../../shared/search'
import { findTextOf } from '../../../shared/tags'
import type { FileItem } from '../shell/items'
import { useOwnWorkItemChanges } from '../workItems/useWorkItems'
import { useWorkspaceChanges } from '../workspaceChanges'
import type { Reveal } from './reveal'
import { opensToSide } from '../platform'

/** How long typing must pause before the Search view searches. */
export const SEARCH_DEBOUNCE_MS = 200

/** Files shown at first, and added by each "Show more". */
const PAGE_FILES = 200

const MARKERS = { note: '¶', canvas: '◇', workItem: '#', pdf: '▤', spreadsheet: '▦' } as const

/** Opens a match's file at the match; `toSide` for ⌘-click (Ctrl-click on Windows). */
export type OpenMatch = (item: FileItem, reveal: Reveal, options: { toSide: boolean }) => void

type Shown =
  | { status: 'idle' }
  | { status: 'searching'; query: string; previous?: SearchResults }
  | { status: 'done'; query: string; results: SearchResults }
  | { status: 'failed'; query: string; message: string }

/**
 * The Search view: every match across notes, Work Items and canvas text,
 * grouped by file, most recently changed first. It searches as you type and
 * again whenever files change, so no result points at a stale line.
 */
export function SearchView({
  onOpen,
  focusRequest,
  queryRequest,
}: {
  onOpen: OpenMatch
  focusRequest: number
  /** A query to search for, put in the box: a tag's `tag:name` (Work Item 212) or a note's Search for "…" (Work Item 217); a new `n` searches again. */
  queryRequest?: { query: string; n: number }
}) {
  const [query, setQuery] = useState('')
  const [shown, setShown] = useState<Shown>({ status: 'idle' })
  const [maxFiles, setMaxFiles] = useState(PAGE_FILES)
  const [collapsed, setCollapsed] = useState<ReadonlySet<string>>(new Set())
  const input = useRef<HTMLInputElement>(null)
  /** Searches finish in order of asking; only the latest counts. */
  const searches = useRef(0)

  useEffect(() => {
    if (focusRequest === 0) return
    input.current?.focus()
    input.current?.select()
  }, [focusRequest])

  useEffect(() => {
    if (!queryRequest) return
    setQuery(queryRequest.query)
    setMaxFiles(PAGE_FILES)
  }, [queryRequest])

  function search(text: string, files: number) {
    const id = ++searches.current
    if (!isSearchable(text)) {
      setShown({ status: 'idle' })
      return
    }
    setShown((current) => ({
      status: 'searching',
      query: text,
      previous: current.status === 'done' && current.query === text ? current.results : undefined,
    }))
    window.desktop.search.run(text, { maxFiles: files }).then(
      (results) => id === searches.current && setShown({ status: 'done', query: text, results }),
      (error: unknown) =>
        id === searches.current && setShown({ status: 'failed', query: text, message: error instanceof Error ? error.message : String(error) }),
    )
  }

  // Searches as you type, once typing pauses.
  useEffect(() => {
    const timer = setTimeout(() => search(query, maxFiles), SEARCH_DEBOUNCE_MS)
    return () => clearTimeout(timer)
  }, [query, maxFiles])

  // Claude, an editor or the app changed files: search again, so lines and excerpts stay true.
  const searchAgain = () => {
    if (isSearchable(query)) search(query, maxFiles)
  }
  useWorkspaceChanges(searchAgain)
  useOwnWorkItemChanges(searchAgain)

  const results = shown.status === 'done' ? shown.results : shown.status === 'searching' ? shown.previous : undefined
  const matchCount = results?.files.reduce((sum, file) => sum + file.matches.length, 0) ?? 0

  function toggle(path: string) {
    setCollapsed((current) => {
      const next = new Set(current)
      if (!next.delete(path)) next.add(path)
      return next
    })
  }

  return (
    <div className="flex flex-col gap-2">
      <div className="px-3">
        <input
          ref={input}
          type="search"
          aria-label="Search the Workspace"
          placeholder="Search"
          value={query}
          onChange={(event) => {
            setQuery(event.target.value)
            setMaxFiles(PAGE_FILES)
          }}
          className="border-border bg-background focus:border-brand w-full rounded border px-2 py-1 outline-none"
        />
      </div>
      <p role="status" className="text-muted-foreground px-3 text-xs">
        {query.trim() === ''
          ? ''
          : !isSearchable(query)
            ? `Type at least ${SEARCH_MIN_QUERY_LENGTH} characters.`
            : shown.status === 'failed'
              ? `Search failed: ${shown.message}`
              : !results
                ? 'Searching…'
                : results.files.length === 0
                  ? 'No results.'
                  : `${matchCount} ${matchCount === 1 ? 'result' : 'results'} in ${results.files.length}${results.moreFiles ? '+' : ''} ${results.files.length === 1 && !results.moreFiles ? 'file' : 'files'}`}
      </p>
      {results && results.files.length > 0 && (
        <ul aria-label="Search results">
          {results.files.map((file) => (
            <FileResults
              key={file.path}
              file={file}
              query={shown.status === 'idle' ? query : shown.query}
              expanded={!collapsed.has(file.path)}
              onToggle={() => toggle(file.path)}
              onOpen={onOpen}
            />
          ))}
        </ul>
      )}
      {results?.moreFiles && (
        <div className="px-3">
          <button type="button" className="text-brand hover:underline" onClick={() => setMaxFiles((files) => files + PAGE_FILES)}>
            Show more
          </button>
        </div>
      )}
    </div>
  )
}

/** Work Items in a done State are found too, and marked as such. */
const isFinished = (file: SearchFile) => file.done === true

function FileResults({
  file,
  query,
  expanded,
  onToggle,
  onOpen,
}: {
  file: SearchFile
  query: string
  expanded: boolean
  onToggle: () => void
  onOpen: OpenMatch
}) {
  const item: FileItem = { kind: file.kind, path: file.path }
  const open = (match: SearchMatch, event: React.MouseEvent | React.KeyboardEvent) =>
    // A tag's match is found in the editor as `#tag`, not as `tag:tag`.
    onOpen(item, { query: findTextOf(query), match }, { toSide: opensToSide(event) })
  return (
    <li aria-label={file.title} data-path={file.path} data-state={file.state} data-done={file.done || undefined}>
      <button
        type="button"
        aria-expanded={expanded}
        title={file.path}
        className="hover:bg-muted flex w-full items-center gap-1.5 py-0.5 pr-2 pl-3 text-left select-none"
        onClick={onToggle}
      >
        <span aria-hidden className="text-muted-foreground w-3 text-center text-[10px]">
          {expanded ? '▾' : '▸'}
        </span>
        <span aria-hidden className="text-muted-foreground w-3 text-center">
          {MARKERS[file.kind]}
        </span>
        <span className={`min-w-0 flex-1 truncate font-medium ${isFinished(file) ? 'text-muted-foreground line-through' : ''}`}>
          {file.title}
        </span>
        {file.state && (
          <span
            data-testid="search-state"
            className={`shrink-0 rounded px-1 text-[10px] ${isFinished(file) ? 'bg-muted-foreground/15 text-muted-foreground' : 'bg-brand/10 text-brand'}`}
          >
            {file.state}
          </span>
        )}
        <span className="text-muted-foreground shrink-0 text-[10px] tabular-nums">{file.matches.length}</span>
      </button>
      {expanded && (
        <ul>
          {file.matches.map((match) => (
            <li key={`${match.elementId ?? ''}:${match.line}`}>
              <button
                type="button"
                className="hover:bg-muted block w-full truncate py-0.5 pr-2 pl-10 text-left text-xs"
                title={`Line ${match.line}`}
                onClick={(event) => open(match, event)}
              >
                {match.excerpt.slice(0, match.matchStart)}
                <mark className="bg-selected/40 text-foreground rounded-xs">{match.excerpt.slice(match.matchStart, match.matchEnd)}</mark>
                {match.excerpt.slice(match.matchEnd)}
              </button>
            </li>
          ))}
        </ul>
      )}
    </li>
  )
}
