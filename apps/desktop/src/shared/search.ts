// Search's matching rules (#23), shared by the main process, which scans the
// Workspace, and the renderer, which finds a result's match again in an open
// editor. Adapted from Hubble's `apps/desktop/src/lib/searchContent.ts`
// (commit c08f9e40873a4d7a9e400a1f935f6f314e6efdbd, MIT).

/** Shorter queries match too much to be useful. */
export const SEARCH_MIN_QUERY_LENGTH = 3

/** Larger files are skipped: they are rarely notes, and reading them would stall every search. */
export const SEARCH_MAX_FILE_BYTES = 2 * 1024 * 1024

/** Characters of context either side of a match in its excerpt. */
const EXCERPT_CONTEXT_CHARS = 40

export interface SearchMatch {
  /** 1-based line of the file (of the text element, in a canvas). */
  line: number
  /** The line, inline Markdown removed, cut to a window around the match. */
  excerpt: string
  /** Where the match sits in `excerpt`. */
  matchStart: number
  matchEnd: number
  /** A canvas match: the id of the text element it is in. */
  elementId?: string
}

/** Whether a query is long enough to search for. */
export function isSearchable(query: string): boolean {
  return query.trim().length >= SEARCH_MIN_QUERY_LENGTH
}

/**
 * A line as it reads with inline Markdown removed: link and image text without
 * their targets, wiki links as their alias or target, code without backticks,
 * emphasis without its markers.
 */
export function stripInlineMarkdown(line: string): string {
  return (
    line
      .replace(/!?\[\[([^\]|]*)\|([^\]]*)\]\]/g, '$2')
      .replace(/!?\[\[([^\]]*)\]\]/g, '$1')
      .replace(/!\[([^\]]*)\]\([^)]*\)/g, '$1')
      .replace(/\[([^\]]+)\]\([^)]*\)/g, '$1')
      .replace(/`+([^`]*)`+/g, '$1')
      // Markers strip only when they could open and close emphasis: no space
      // just inside the pair, and for underscores no word character just
      // outside, so snake_case and stray asterisks in prose stay searchable.
      .replace(/\*\*(?!\s)([^*]+?)(?<!\s)\*\*/g, '$1')
      .replace(/\*(?!\s)([^*]+?)(?<!\s)\*/g, '$1')
      .replace(/(?<!\w)__(?!\s)([^_]+?)(?<!\s)__(?!\w)/g, '$1')
      .replace(/(?<!\w)_(?!\s)([^_]+?)(?<!\s)_(?!\w)/g, '$1')
      .replace(/~~(?!\s)([^~]+?)(?<!\s)~~/g, '$1')
  )
}

/** The lines of a text, without carriage returns. */
function linesOf(text: string): string[] {
  return text.split('\n').map((line) => line.replace(/\r$/, ''))
}

/** The match on one line, with a windowed excerpt; null when the line doesn't match. */
export function matchOnLine(line: string, needle: string, lineNumber: number): SearchMatch | null {
  const at = line.toLowerCase().indexOf(needle)
  if (at === -1) return null
  const windowStart = Math.max(0, at - EXCERPT_CONTEXT_CHARS)
  const windowEnd = Math.min(line.length, at + needle.length + EXCERPT_CONTEXT_CHARS)
  const windowed = line.slice(windowStart, windowEnd)
  // Trim only outside the match: leading whitespace sits before it and trailing after it.
  const leading = windowed.length - windowed.trimStart().length
  const prefix = windowStart > 0 ? '…' : ''
  const suffix = windowEnd < line.length ? '…' : ''
  const matchStart = at - windowStart - leading + prefix.length
  return {
    line: lineNumber,
    excerpt: `${prefix}${windowed.trim()}${suffix}`,
    matchStart,
    matchEnd: matchStart + needle.length,
  }
}

/**
 * Literal, case-insensitive matches in Markdown, one per matching line, with
 * inline Markdown ignored. Deliberately not a regex: user input would need
 * escaping anyway, and a regex dialect is a promise not worth making.
 */
export function findMatchesInMarkdown(text: string, query: string, maxMatches = Infinity): SearchMatch[] {
  const needle = query.trim().toLowerCase()
  if (!needle) return []
  const matches: SearchMatch[] = []
  const lines = linesOf(text)
  for (let index = 0; index < lines.length && matches.length < maxMatches; index++) {
    const match = matchOnLine(stripInlineMarkdown(lines[index]!), needle, index + 1)
    if (match) matches.push(match)
  }
  return matches
}

/** Literal, case-insensitive matches in a plain text, such as a canvas text element. */
export function findMatchesInPlainText(text: string, query: string, maxMatches = Infinity): SearchMatch[] {
  const needle = query.trim().toLowerCase()
  if (!needle) return []
  const matches: SearchMatch[] = []
  const lines = linesOf(text)
  for (let index = 0; index < lines.length && matches.length < maxMatches; index++) {
    const match = matchOnLine(lines[index]!, needle, index + 1)
    if (match) matches.push(match)
  }
  return matches
}

/** The line after a leading `---` frontmatter block (1-based), or 1 when there is none. */
function bodyStart(lines: string[]): number {
  if (lines[0] !== '---') return 1
  const end = lines.indexOf('---', 1)
  return end === -1 ? 1 : end + 2
}

/**
 * Which of the editor's find matches a search result is: how many times the
 * query occurs in the note's body before `line`. The editor shows the body
 * only (frontmatter is the properties panel), with inline Markdown rendered,
 * so the count is over the body's lines with inline Markdown removed. Null
 * for a match in the frontmatter, which the editor's find can't reach.
 */
export function matchOrdinal(text: string, line: number, query: string): number | null {
  const needle = query.trim().toLowerCase()
  const lines = linesOf(text)
  const start = bodyStart(lines)
  if (!needle || line < start) return null
  let count = 0
  for (let index = start - 1; index < line - 1 && index < lines.length; index++) {
    const haystack = stripInlineMarkdown(lines[index]!).toLowerCase()
    for (let at = haystack.indexOf(needle); at !== -1; at = haystack.indexOf(needle, at + needle.length)) count++
  }
  return count
}
