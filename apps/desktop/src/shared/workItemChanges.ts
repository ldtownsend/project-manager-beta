import type { ApiEvents } from './api'
import { idFromFileName, workItemRepoOf } from './workItems'

export type WorkItemChange = ApiEvents['workItems.sync.changed']

/** Follows an Azure DevOps draft's virtual path after the server numbers it. */
export function followDraft(path: string, event: WorkItemChange) {
  const draft = event.rekeyed
  if (!draft?.path || draft.repo !== workItemRepoOf(path)) return path
  return idFromFileName(path) === Number(draft.from.split('|').at(-1)) ? draft.path : path
}

const isBroadChange = (change: WorkItemChange) => !change.rekeyed && change.uids === undefined && change.paths === undefined

/** Combines two Work Item change events so rapid bursts can be delivered once. */
export function mergeWorkItemChanges(a: WorkItemChange | undefined, b: WorkItemChange): WorkItemChange {
  if (!a) return b
  const rekeyed = b.rekeyed ?? a.rekeyed
  if (isBroadChange(a) || isBroadChange(b)) return rekeyed ? { rekeyed } : {}
  const uids = [...new Set([...(a.uids ?? []), ...(b.uids ?? [])])]
  const paths = [...new Set([...(a.paths ?? []), ...(b.paths ?? [])])]
  return {
    ...(rekeyed ? { rekeyed } : {}),
    ...(a.uids !== undefined || b.uids !== undefined ? { uids } : {}),
    ...(a.paths !== undefined || b.paths !== undefined ? { paths } : {}),
  }
}

/** Whether a change event affects the Work Item open at `path` (with optional `uid`). */
export function affectsWorkItem(change: WorkItemChange, path: string, uid?: string): boolean {
  if (isBroadChange(change)) return true
  if (change.rekeyed) {
    if (uid && (uid === change.rekeyed.from || uid === change.rekeyed.to)) return true
    if (change.rekeyed.path === path || followDraft(path, change) !== path) return true
  }
  if (uid && change.uids?.includes(uid)) return true
  if (change.paths?.length) {
    const repo = workItemRepoOf(path)
    const id = idFromFileName(path)
    for (const candidate of change.paths) {
      if (candidate === path) return true
      if (repo !== null && id !== null && workItemRepoOf(candidate) === repo && idFromFileName(candidate) === id) return true
    }
  }
  return false
}
