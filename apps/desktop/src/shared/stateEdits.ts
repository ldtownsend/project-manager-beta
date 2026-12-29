import type { CheckedWorkItem, State, StateSources, WorkspaceState } from './workItems'

// The rules for editing a Workspace's States in Settings (Work Item 228),
// shared by the Settings page, which says what's wrong as you type, and the
// main process, which refuses a list that breaks them. They are the rules
// `workspaceStatesOf` reads a list by, worded for the person editing it.

/** What's wrong with naming the State at `index` `name`, or null when nothing is. */
export function stateNameProblem(states: readonly WorkspaceState[], index: number, name: string): string | null {
  const clean = name.trim()
  if (clean === '') return 'A State needs a name.'
  if (states.some((state, j) => j !== index && state.name.toLowerCase() === clean.toLowerCase())) return `There's already a State called ${clean}.`
  return null
}

/** What's wrong with a whole list, or null: at least one State, each named and unique, and at least one done. */
export function statesProblem(states: readonly WorkspaceState[]): string | null {
  if (states.length === 0) return 'There must be at least one State.'
  for (const [index, state] of states.entries()) {
    const problem = stateNameProblem(states.slice(0, index + 1), index, state.name)
    if (problem) return problem
  }
  if (!states.some((state) => state.done)) return 'At least one State must be done.'
  return null
}

/**
 * The Work Items holding the Workspace State `state`: what a rename or delete of
 * it touches. A Local Repo's only, since an ADO-backed Repo's States aren't the
 * Workspace's to edit, whatever they're named (ADR 0009). Invalid ones are
 * never rewritten, so never count.
 */
export function heldInState(checked: readonly CheckedWorkItem[], sources: StateSources, state: State) {
  return checked.flatMap((c) => (c.status === 'valid' && c.item.state === state && sources.repos[c.repo]?.backend !== 'ado' ? [c] : []))
}

/** "1 Work Item is in X" or "N Work Items are in X". */
export function heldSentence(count: number, state: string): string {
  return count === 1 ? `1 Work Item is in ${state}` : `${count} Work Items are in ${state}`
}

/** Where Add State puts a new State: just before the first done one. */
export function addStateIndex(states: readonly WorkspaceState[]): number {
  const firstDone = states.findIndex((state) => state.done)
  return firstDone === -1 ? states.length : firstDone
}
