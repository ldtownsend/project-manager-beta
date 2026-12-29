import { diffLines } from 'diff'

// What a Chat shows of the files Claude touches (#44): the diff on Write and
// Edit cards, and which bits of its text are file paths worth linking.

/** One row of a diff: a line as it was, gone, or new; or a fold of unchanged lines. */
export type DiffRow = { kind: 'same' | 'removed' | 'added'; text: string } | { kind: 'skipped'; count: number }

/** Unchanged lines kept either side of a change; longer stretches fold. */
const CONTEXT = 3

/** Old against new, line by line, for reviewing Claude's change. `before` is null for a new file. */
export function lineDiff(before: string | null, after: string): DiffRow[] {
  const rows: DiffRow[] = []
  for (const part of diffLines(withFinalNewline(before ?? ''), withFinalNewline(after))) {
    const kind = part.added ? 'added' : part.removed ? 'removed' : 'same'
    for (const text of part.value.replace(/\n$/, '').split('\n')) rows.push({ kind, text })
  }
  return fold(rows)
}

/**
 * A patch of one file as diff rows, with the unchanged lines it leaves out folded; undefined when the
 * text isn't a patch. A patch cut short shows as far as it goes.
 */
export function patchDiff(patch: string): DiffRow[] | undefined {
  const rows: DiffRow[] = []
  let inHunk = false
  /** The next line of the old file, from 1. */
  let line = 1
  /** The last line of the old file, just removed, when it had no newline. */
  let unended: DiffRow | undefined
  for (const text of patch.replace(/\n$/, '').split('\n')) {
    const hunk = /^@@ -(\d+)(?:,(\d+))? \+\d+(?:,\d+)? @@/.exec(text)
    if (hunk) {
      // A hunk that only adds names the line before it.
      const start = Number(hunk[1]) + (hunk[2] === '0' ? 1 : 0)
      if (start > line) rows.push({ kind: 'skipped', count: start - line })
      line = start
      inHunk = true
      continue
    }
    if (!inHunk) continue
    const kind = text.startsWith('+') ? 'added' : text.startsWith('-') ? 'removed' : text.startsWith(' ') || text === '' ? 'same' : undefined
    // "\\ No newline at end of file", or the note after a patch cut short.
    if (!kind) {
      unended = rows.at(-1)
      const before = rows.at(-2)
      // The last line, only without its newline now: unchanged too.
      if (unended?.kind === 'added' && before?.kind === 'removed' && before.text === unended.text) rows.splice(-2, 2, { kind: 'same', text: unended.text })
      continue
    }
    // The same line again, now with its newline: unchanged, as `lineDiff` has it.
    if (kind === 'added' && unended?.kind === 'removed' && unended.text === text.slice(1)) {
      rows[rows.length - 1] = { kind: 'same', text: unended.text }
      unended = undefined
      continue
    }
    unended = undefined
    rows.push({ kind, text: text.slice(1) })
    if (kind !== 'added') line++
  }
  return inHunk ? rows : undefined
}

/** So a newline added or dropped at the very end doesn't show the last line as changed. */
const withFinalNewline = (text: string) => (text === '' || text.endsWith('\n') ? text : `${text}\n`)

/** Folds unchanged lines more than CONTEXT away from any change. */
function fold(rows: DiffRow[]): DiffRow[] {
  const near = rows.map(() => false)
  rows.forEach((row, i) => {
    if (row.kind === 'same') return
    for (let j = Math.max(0, i - CONTEXT); j <= Math.min(rows.length - 1, i + CONTEXT); j++) near[j] = true
  })
  const folded: DiffRow[] = []
  rows.forEach((row, i) => {
    if (near[i] || row.kind !== 'same') return void folded.push(row)
    const last = folded.at(-1)
    if (last?.kind === 'skipped') last.count++
    else folded.push({ kind: 'skipped', count: 1 })
  })
  return folded
}

/**
 * A file path, perhaps with `:line[:column]`: optional `/`, `./` or `../`,
 * folders, then a name with an extension. Spaces aren't allowed, since in
 * running text they can't be told apart; a Markdown link's target can have them.
 */
const PATH = /^(\.{0,2}\/)?([\w@.+~-]+\/)*[\w@~][\w@.+~-]*\.[A-Za-z]\w{0,9}(:\d+){0,2}$/

/** An absolute path as macOS, Linux or Windows writes one, whose names may hold spaces (`~/Library/Application Support`). */
const ABSOLUTE = /^(\/|[A-Za-z]:[\\/]|\\\\)([^\\/\n]+[\\/])*[^\\/\n]*\.[A-Za-z]\w{0,9}(:\d+){0,2}$/

/** A path from a folder, whose names may hold spaces and apostrophes: only taken for one between quotes. */
const SPACED = /^(\.{0,2}\/)?([\w@.+~'’ -]+\/)+[\w@~][\w@.+~'’ -]*\.[A-Za-z]\w{0,9}(:\d+){0,2}$/

/** The longest text taken for one path. */
const MAX_PATH = 1024

/** Whether a piece of code or a line of tool output, taken whole, looks like a file path. */
export function looksLikePath(text: string): boolean {
  return PATH.test(text) || (text.length <= MAX_PATH && ABSOLUTE.test(text))
}

/** What may follow a path in a sentence. */
const BOUNDARY = String.raw`(?=$|\s|[)\]}>"'’”,;!?]|\.(?!\w)|:(?!\d))`
/** A character of one name in a path in prose: not one that ends a sentence, so a path isn't read on into the next. */
const NAME_CHAR = String.raw`(?:(?![.!?]\s)[^\\/\n"<>|])`
/** A folder's name and its separator, and a file's name with an extension: neither starts with a space, and each is bounded. */
const SEGMENT = String.raw`(?!\s)${NAME_CHAR}{1,120}?(?<!\s)[\\/]`
const FILE = String.raw`(?!\s)${NAME_CHAR}{0,120}?\.[A-Za-z]\w{0,9}(?::\d+){0,2}`

/** Paths under `folder` in prose: the folder is known, so the spaces in them can be told from those around them. */
const underFolder = (folder: string) =>
  new RegExp(String.raw`(?<![^\s([{<"'“‘])${folder.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}[\\/](?:${SEGMENT})*?${FILE}${BOUNDARY}`, 'g')

/** Text between a pair of quotes; a `'` or `’` with a letter after it is an apostrophe. */
const QUOTED = [/"([^"\n]+)"/g, /“([^”\n]+)”/g, /(?<!\w)'((?:[^'\n]|'(?=\w))+)'(?!\w)/g, /(?<!\w)‘((?:[^’\n]|’(?=\w))+)’(?!\w)/g]

export interface PathSpan {
  start: number
  end: number
  /** Shorter paths within a quoted one that could as well be a command (`"node scripts/build.js"`): for when the whole is no file. */
  inner?: PathSpan[]
}

/**
 * Where file paths sit in plain running text: a word that is a path with a
 * folder (`research/fonts.md`) or an absolute path, less surrounding
 * punctuation; one between quotes; and one under any of `folders`, the Chat's
 * own, absolute. The last two may have spaces. Bare names (`Inbox.md`) are left
 * alone there, as ordinary words often look like them; in code they're linked.
 */
export function pathsInText(text: string, folders: readonly string[] = []): PathSpan[] {
  const found: PathSpan[] = []
  const overlapping = (spans: PathSpan[], start: number, end: number) => spans.find((span) => start < span.end && end > span.start)
  const inOrder = (spans: PathSpan[]) => spans.sort((a, b) => a.start - b.start)
  /** Takes a span, unless one is there already; within a quoted one that may be a command, as one of its inner ones. */
  const add = (start: number, end: number) => {
    const over = overlapping(found, start, end)
    if (!over) found.push({ start, end })
    else if (over.inner && start >= over.start && end <= over.end && !overlapping(over.inner, start, end)) over.inner.push({ start, end })
  }
  for (const quoted of QUOTED) {
    for (const match of text.matchAll(quoted)) {
      const content = match[1]!
      const absolute = ABSOLUTE.test(content)
      if (content.length > MAX_PATH || !(absolute || SPACED.test(content))) continue
      const start = match.index + 1
      const end = start + content.length
      if (overlapping(found, start, end)) continue
      found.push(absolute ? { start, end } : { start, end, inner: [] })
    }
  }
  // The longest folder first, when one is inside another.
  for (const folder of [...folders].sort((a, b) => b.length - a.length)) {
    for (const match of text.matchAll(underFolder(folder))) add(match.index, match.index + match[0].length)
  }
  for (const word of text.matchAll(/\S+/g)) {
    const lead = /^[("'‘“<]*/.exec(word[0])![0].length
    const trail = /[)"'’”>.,;:!?]*$/.exec(word[0].slice(lead))![0].length
    const candidate = word[0].slice(lead, word[0].length - trail)
    if (candidate.includes('/') && looksLikePath(candidate)) add(word.index + lead, word.index + lead + candidate.length)
  }
  for (const span of found) if (span.inner) inOrder(span.inner)
  return inOrder(found)
}
