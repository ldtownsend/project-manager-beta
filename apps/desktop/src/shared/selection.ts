// Selecting several Work Items at once (Work Item 234), as a pure model over
// paths: the Active Board uses it with a group per Column, and the Backlog
// and Archive tables (Work Items 235 and 236) with their rows. Nothing here
// knows about Columns or States; a "group" is just a run of paths in the
// order shown, the span a ⇧-click range and a select-all box cover.

/** The selected paths, and the last one toggled, where a ⇧-click range starts. */
export interface Selection {
  readonly paths: ReadonlySet<string>
  readonly anchor: string | null
}

export const EMPTY_SELECTION: Selection = { paths: new Set(), anchor: null }

/** The keys held during a click: ⌘ (`meta`) and ⇧ (`shift`). */
export interface ClickModifiers {
  meta: boolean
  shift: boolean
}

/** What a click on an item does: open it (nothing selected, no modifier) or change the selection. */
export type ClickOutcome = { kind: 'open' } | { kind: 'select'; selection: Selection }

/** Adds `path` to the selection, or takes it out, making it the anchor. */
export function toggle(selection: Selection, path: string): Selection {
  const paths = new Set(selection.paths)
  if (!paths.delete(path)) paths.add(path)
  return { paths, anchor: path }
}

/**
 * A click on the item at `path`. With nothing selected and no modifier it
 * opens the item. ⌘-click toggles it, and so does a plain click while
 * anything is selected. ⇧-click adds the range from the anchor to it when
 * both are in one of `groups`; otherwise it toggles.
 */
export function clickItem(selection: Selection, path: string, modifiers: ClickModifiers, groups: readonly (readonly string[])[]): ClickOutcome {
  if (!modifiers.meta && !modifiers.shift && selection.paths.size === 0) return { kind: 'open' }
  if (modifiers.shift && selection.anchor !== null) {
    const group = groups.find((g) => g.includes(path) && g.includes(selection.anchor!))
    if (group) {
      const [from, to] = [group.indexOf(selection.anchor), group.indexOf(path)].sort((x, y) => x - y) as [number, number]
      return { kind: 'select', selection: { paths: new Set([...selection.paths, ...group.slice(from, to + 1)]), anchor: selection.anchor } }
    }
  }
  return { kind: 'select', selection: toggle(selection, path) }
}

/** How much of a group is selected, for its tri-state select-all box. */
export function groupState(selection: Selection, group: readonly string[]): 'none' | 'some' | 'all' {
  const count = group.filter((path) => selection.paths.has(path)).length
  if (count === 0) return 'none'
  return count === group.length ? 'all' : 'some'
}

/** A select-all box clicked: the whole group selected, or cleared once all of it was. Other groups stay as they are. */
export function toggleGroup(selection: Selection, group: readonly string[]): Selection {
  const paths = new Set(selection.paths)
  if (groupState(selection, group) === 'all') for (const path of group) paths.delete(path)
  else for (const path of group) paths.add(path)
  const anchor = selection.anchor !== null && paths.has(selection.anchor) ? selection.anchor : null
  return { paths, anchor }
}

/**
 * The selection without paths no longer `shown` (moved away, deleted, or
 * outside the view now): the same object when nothing drops out.
 */
export function keepShown(selection: Selection, shown: readonly string[]): Selection {
  const visible = new Set(shown)
  if ([...selection.paths].every((path) => visible.has(path))) return selection
  const paths = new Set([...selection.paths].filter((path) => visible.has(path)))
  return { paths, anchor: selection.anchor !== null && paths.has(selection.anchor) ? selection.anchor : null }
}

/** The selected paths in the order `shown` lists them. */
export function inOrder(selection: Selection, shown: readonly string[]): string[] {
  return shown.filter((path) => selection.paths.has(path))
}
