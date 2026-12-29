// The Board's add and Parent filter (#39) as pure functions: which types the
// + makes for the type pills on, which Work Items the Parent filter offers,
// and what a new Work Item gets from the Board's view.

import type { NewWorkItem } from './api'
import { boardLayout, boardRepo, byRank, byRepo, LEVEL_TYPES, parentLevel, type BoardView } from './board'
import { tableRepos } from './queueTable'
import { idFromFileName, PARENT_TYPES, validItems, workItemRepoOf, type CheckedWorkItem, type WorkItem, type WorkItemType } from './workItems'

/** The types the + makes, the default first: the types the cards show (with no pill on, a User Story, a Bug or an Issue). */
export function addableTypes(types: readonly WorkItemType[]): readonly WorkItemType[] {
  return boardLayout(types).cardTypes
}

/**
 * What the Parent filter offers for the pills on: the Work Items of the
 * innermost box level, by Repo (home first) and then ID; only those in
 * `repo` when the Board is on one. A saved `repo` holding no Work Items is
 * All Repos, as on the Board (`boardRepo`). None when no box is drawn (Epics).
 */
export function parentChoices(checked: readonly CheckedWorkItem[], types: readonly WorkItemType[], repo: string | null = null): WorkItem[] {
  const level = parentLevel(types)
  if (!level) return []
  const parentType = LEVEL_TYPES[level][0]!
  const shown = boardRepo(repo, tableRepos(checked))
  return checked
    .flatMap((c) => (c.status === 'valid' && c.item.type === parentType && (shown === null || c.repo === shown) ? [c.item] : []))
    .sort((a, b) => byRepo(a.repo, b.repo) || a.id - b.id)
}

/**
 * The Parents the + offers a new `type` when the Parent filter is on a Work
 * Item above that type's own Parent (#202): with User Stories shown straight
 * in Epic boxes, the filtered Epic's Features, by rank, the first the default.
 * Empty when it has none, so nothing is added that the filter would hide; null
 * when the + needs no choice (`newBoardWorkItem` finds the Parent itself).
 */
export function addParents(checked: readonly CheckedWorkItem[], view: BoardView, type: WorkItemType): WorkItem[] | null {
  const { parent } = view.filter
  const level = parentLevel(view.types)
  const wanted = PARENT_TYPES[type]
  if (parent === undefined || level === null || wanted.length === 0 || wanted.includes(LEVEL_TYPES[level][0]!)) return null
  const repo = workItemRepoOf(parent) ?? ''
  const id = idFromFileName(parent)
  return validItems(checked)
    .filter((item) => item.repo === repo && item.parent === id && wanted.includes(item.type))
    .sort(byRank)
}

/**
 * What the + asks to create. With the Parent filter on, the new Work Item goes
 * in that Parent's Repo, and under it when it may be the new type's Parent
 * (User Stories shown straight in Epic boxes go in the Epic's Repo, unparented,
 * unless `under` names one of its Features).
 * Otherwise it goes in `repo` (the Repo group it was added from), else the
 * Repo the Board is on, else the home repo. A Parent chosen from
 * `addParents` (`under`) wins over all of that. It starts in Active, so it lands
 * on the Board it was added from, in the first State (`createWorkItem`'s
 * default) (Work Item 233).
 */
export function newBoardWorkItem(view: BoardView, type: WorkItemType, title: string, repo?: string, under?: WorkItem): NewWorkItem {
  if (under) return { type, title: title.trim(), ...(under.repo !== '' ? { repo: under.repo } : {}), parent: under.id, queue: 'Active' }
  const { parent } = view.filter
  const filtered = parent !== undefined ? idFromFileName(parent) : null
  const level = parentLevel(view.types)
  const parentId = level !== null && PARENT_TYPES[type].includes(LEVEL_TYPES[level][0]!) ? filtered : null
  const target = parent !== undefined && filtered !== null ? (workItemRepoOf(parent) ?? '') : (repo ?? view.repo ?? '')
  return { type, title: title.trim(), ...(target !== '' ? { repo: target } : {}), ...(parentId !== null ? { parent: parentId } : {}), queue: 'Active' }
}

/**
 * What the Backlog's New Work Item + asks to create (Work Item 235): a Work
 * Item of any type in the Backlog, in the first State (`createWorkItem`'s
 * default), in `repo` (the Repo the table's filter is on) or the home repo.
 */
export function newBacklogWorkItem(type: WorkItemType, title: string, repo?: string | null): NewWorkItem {
  return { type, title: title.trim(), ...(repo ? { repo } : {}), queue: 'Backlog' }
}
