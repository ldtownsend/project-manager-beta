import { diffArrays } from 'diff'

export type MergeResult = { status: 'merged'; text: string } | { status: 'conflict' }

/** A change one side made: base lines [start, end) became `lines`. */
interface Hunk {
  start: number
  end: number
  lines: string[]
}

/** Lines with their newline kept, so joining them gives back the exact text. */
const linesOf = (text: string) => (text === '' ? [] : text.split(/(?<=\n)/))

function hunks(base: string[], side: string[]): Hunk[] {
  const result: Hunk[] = []
  let at = 0
  let open: Hunk | null = null
  for (const part of diffArrays(base, side)) {
    if (!part.added && !part.removed) {
      open = null
      at += part.value.length
      continue
    }
    if (!open) {
      open = { start: at, end: at, lines: [] }
      result.push(open)
    }
    if (part.removed) {
      at += part.value.length
      open.end = at
    } else {
      open.lines.push(...part.value)
    }
  }
  return result
}

/**
 * Two changes overlap when they touch the same base lines, or insert at the
 * same place. Changes to neighbouring lines don't: a paragraph edited by
 * Claude next to one you're typing in still merges.
 */
function overlaps(a: { start: number; end: number }, b: { start: number; end: number }): boolean {
  if (a.start === a.end && b.start === b.end) return a.start === b.start
  if (a.start === a.end) return b.start < a.start && a.start < b.end
  if (b.start === b.end) return a.start < b.start && b.start < a.end
  return a.start < b.end && b.start < a.end
}

/** The side's text for base lines [start, end), with its hunks in that range applied. */
function region(base: string[], side: Hunk[], start: number, end: number): string[] {
  const out: string[] = []
  let at = start
  for (const hunk of side) {
    out.push(...base.slice(at, hunk.start), ...hunk.lines)
    at = hunk.end
  }
  out.push(...base.slice(at, end))
  return out
}

/**
 * Merges the user's unsaved text and a new text on disk, both made from the
 * last saved text, line by line (frontmatter is just more lines). Pure, so
 * notes, Work Items and anything else that edits text share it (#32).
 * Overlapping changes that differ are a conflict for the user to settle.
 */
export function threeWayMerge(saved: string, mine: string, disk: string): MergeResult {
  if (mine === saved || mine === disk) return { status: 'merged', text: disk }
  if (disk === saved) return { status: 'merged', text: mine }

  const base = linesOf(saved)
  const changes = [
    ...hunks(base, linesOf(mine)).map((hunk) => ({ ...hunk, side: 'mine' as const })),
    ...hunks(base, linesOf(disk)).map((hunk) => ({ ...hunk, side: 'disk' as const })),
  ].sort((a, b) => a.start - b.start || a.end - b.end)

  const out: string[] = []
  let at = 0
  let i = 0
  while (i < changes.length) {
    // Gather every change that overlaps the cluster so far.
    const cluster = [changes[i]!]
    let start = changes[i]!.start
    let end = changes[i]!.end
    for (i++; i < changes.length && cluster.some((change) => overlaps(change, changes[i]!)); i++) {
      cluster.push(changes[i]!)
      start = Math.min(start, changes[i]!.start)
      end = Math.max(end, changes[i]!.end)
    }
    const ofMine = cluster.filter((change) => change.side === 'mine')
    const ofDisk = cluster.filter((change) => change.side === 'disk')
    const mineText = region(base, ofMine, start, end)
    if (ofMine.length && ofDisk.length && mineText.join('') !== region(base, ofDisk, start, end).join('')) {
      return { status: 'conflict' }
    }
    out.push(...base.slice(at, start), ...(ofMine.length ? mineText : region(base, ofDisk, start, end)))
    at = end
  }
  out.push(...base.slice(at))
  return { status: 'merged', text: out.join('') }
}
