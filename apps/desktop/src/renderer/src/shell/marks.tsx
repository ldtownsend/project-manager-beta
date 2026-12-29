/**
 * The mark each kind of item carries before its name, on its tab and on the
 * New tab page (Work Items 142–144): the Sidebar's glyph where it has one, as
 * in the Explorer, Claude Sessions and the Work Items view.
 */
export const KIND_MARKS = {
  note: '¶',
  canvas: '◇',
  spreadsheet: '▦',
  pdf: '▤',
  workItem: '#',
  terminal: '>',
  chat: '✦',
  board: '▦',
  // No Sidebar marks for these two: a grid, like the month view, and a globe-like ring.
  calendar: '⊞',
  browser: '◎',
  settings: '⚙',
} as const

export type MarkedKind = keyof typeof KIND_MARKS

/** A kind's mark, muted and hidden from screen readers, which read the name beside it. */
export function KindMark({ kind }: { kind: MarkedKind }) {
  return (
    <span data-mark={kind} aria-hidden className="text-muted-foreground w-3.5 shrink-0 text-center">
      {KIND_MARKS[kind]}
    </span>
  )
}
