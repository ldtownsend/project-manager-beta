// Obsidian-style tags on Notes (Work Item 212): `#tag` in the text, `#parent/child`
// for nesting, and `tags:` in the frontmatter. Shared by the main process, which
// lists and searches them, and the renderer, whose editor draws them as pills.
// Tags are only ever read: nothing here writes a Note, so a Note's tags are
// written as they were.

import { isMap, parseDocument } from 'yaml'

/** A tag found in a text, `from` at its `#` and `to` after its last character. */
export interface TagRange {
  /** As written, without the `#`: `Book`, `parent/child`. */
  tag: string
  from: number
  to: number
}

/** A tag in a Note, on its 1-based line; a frontmatter tag is on its key's line. */
export interface TagOccurrence {
  tag: string
  line: number
  /** In the frontmatter's `tags:` rather than the text. */
  frontmatter: boolean
}

/** A tag in use in the Workspace, and how many Notes have it. */
export interface TagCount {
  /** As first written; tags differing only in case are one tag, as in Obsidian. */
  tag: string
  notes: number
}

/**
 * `#`, after the start or whitespace, then letters, digits, `_`, `-` and `/`.
 * A tag needs one character that isn't a digit (`#2024` is not a tag, `#2024-goals` is).
 * `#` after anything else (`a#b`, `\#b`, a URL's `#fragment`) is not a tag.
 */
const TAG = /(?<=^|\s)#([\p{L}\p{N}\p{M}_\-/]+)/gu
const HAS_NON_DIGIT = /[^\p{N}]/u

/** The characters inline Markdown keeps tags out of: code, links and URLs. */
const NOT_TAGS = [
  /(`+)[^`]*?\1/g, // inline code
  /!?\[\[[^\]\n]*\]\]/g, // wiki links and embeds, `[[Note#Heading]]`
  /!?\[[^\]\n]*\]\([^)\n]*\)/g, // Markdown links and images, text and target
  /<[a-z][a-z0-9+.-]*:[^>\s]*>/gi, // autolinks
  /\b[a-z][a-z0-9+.-]*:\/\/\S+/gi, // bare URLs
  // Emphasis markers just before a tag, `**#tag**`: the editor shows the tag with nothing before it.
  /(?<=^|\s)[*~=]+(?=#)/g,
]

/** Blanks out a span with spaces, keeping every other character where it was. */
const blank = (text: string) => text.replace(/[^\n]/g, ' ')

/** The tags in one stretch of text whose code and links are already left out. */
export function tagRangesIn(text: string): TagRange[] {
  const ranges: TagRange[] = []
  for (const match of text.matchAll(TAG)) {
    const tag = match[1]!
    if (!HAS_NON_DIGIT.test(tag)) continue
    ranges.push({ tag, from: match.index, to: match.index + 1 + tag.length })
  }
  return ranges
}

/** The tags in a line of Markdown: inline code, links and URLs are left out. */
export function tagRangesInMarkdownLine(line: string): TagRange[] {
  let masked = line
  for (const pattern of NOT_TAGS) masked = masked.replace(pattern, blank)
  return tagRangesIn(masked)
}

const FENCE = /^ {0,3}(`{3,}|~{3,})/

/** The lines of a text, without carriage returns. */
const linesOf = (text: string) => text.split('\n').map((line) => line.replace(/\r$/, ''))

/** Where a leading `---` frontmatter block ends: the index of its closing line, or -1 when there is none. */
function frontMatterEnd(lines: string[]): number {
  if (lines[0] !== '---') return -1
  return lines.indexOf('---', 1)
}

/** A frontmatter `tags:` (or `tag:`) value as tags: a list, or one string split at commas and spaces. */
function frontMatterTagValues(value: unknown): string[] {
  const values = Array.isArray(value) ? value : typeof value === 'string' ? value.split(/[,\s]+/) : []
  return values
    .filter((v): v is string | number => typeof v === 'string' || typeof v === 'number')
    .map((v) => String(v).trim().replace(/^#/, ''))
    .filter((v) => v !== '' && HAS_NON_DIGIT.test(v))
}

/**
 * Every tag in a Note, in file order: its frontmatter `tags:` (or `tag:`),
 * then `#tag` in its text. Text in fenced code, inline code and links has no
 * tags; a heading's `# ` marker is not one (`#` must be followed by a tag's
 * characters), though a tag in a heading's text is, as in Obsidian.
 */
export function tagsInMarkdown(text: string): TagOccurrence[] {
  const lines = linesOf(text)
  const found: TagOccurrence[] = []
  const end = frontMatterEnd(lines)
  if (end !== -1) {
    const doc = parseDocument(lines.slice(1, end).join('\n'), { schema: 'core' })
    if (doc.errors.length === 0 && isMap(doc.contents)) {
      const data = doc.toJSON() as Record<string, unknown>
      for (const key of ['tags', 'tag']) {
        if (!(key in data)) continue
        const line = lines.findIndex((l, i) => i > 0 && i < end && new RegExp(`^${key}\\s*:`).test(l)) + 1
        for (const tag of frontMatterTagValues(data[key])) found.push({ tag, line, frontmatter: true })
      }
    }
  }
  let fence: string | null = null
  for (let index = end + 1; index < lines.length; index++) {
    const line = lines[index]!
    const opener = FENCE.exec(line)?.[1]
    if (fence) {
      if (opener && opener[0] === fence[0] && opener.length >= fence.length && line.trim() === opener) fence = null
      continue
    }
    if (opener) {
      fence = opener
      continue
    }
    for (const { tag } of tagRangesInMarkdownLine(line)) found.push({ tag, line: index + 1, frontmatter: false })
  }
  return found
}

/** Whether `tag` is `wanted` or nested under it, ignoring case: `parent/child` is under `parent`. */
export function tagMatches(tag: string, wanted: string): boolean {
  const a = tag.toLowerCase()
  const b = wanted.replace(/^#/, '').toLowerCase()
  return a === b || a.startsWith(`${b}/`)
}

/** The tags of many Notes, one per tag whatever its case, with how many Notes have it; sorted by name. */
export function countTags(notes: TagOccurrence[][]): TagCount[] {
  const counts = new Map<string, TagCount>()
  for (const occurrences of notes) {
    const seen = new Set<string>()
    for (const { tag } of occurrences) {
      const key = tag.toLowerCase()
      const count = counts.get(key) ?? { tag, notes: 0 }
      if (!seen.has(key)) count.notes++
      seen.add(key)
      counts.set(key, count)
    }
  }
  return [...counts.values()].sort((a, b) => a.tag.localeCompare(b.tag, undefined, { sensitivity: 'base' }))
}

/** A Search query split into its `tag:` filters and the text left to match: `tag:books habits` → `books`, `habits`. */
export function parseTagQuery(query: string): { tags: string[]; text: string } {
  const tags: string[] = []
  const text = query
    .replace(/(?<=^|\s)tag:(\S+)/gi, (_, tag: string) => {
      const name = tag.replace(/^#/, '')
      if (name !== '') tags.push(name)
      return ' '
    })
    .replace(/\s+/g, ' ')
    .trim()
  return { tags, text }
}

/** What an editor opened from a Search result should find: the text, or for a query of tags alone the first tag. */
export function findTextOf(query: string): string {
  const { tags, text } = parseTagQuery(query)
  return tags.length > 0 && text === '' ? `#${tags[0]}` : tags.length > 0 ? text : query
}
