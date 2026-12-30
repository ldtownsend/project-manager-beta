import { useEffect, useEffectEvent, useState } from 'react'
import { WORKSPACE_SETTINGS_FILE } from '../../../shared/api'
import { affectsWorkItem, followDraft, mergeWorkItemChanges, type WorkItemChange } from '../../../shared/workItemChanges'
import { DEFAULT_STATES, stateSources, workItemLabel, type CheckedWorkItem, type StateSources } from '../../../shared/workItems'
import { messageOf } from '../tabFile'
import { latestOnly, useWorkspaceChanges } from '../workspaceChanges'

export { affectsWorkItem, followDraft, mergeWorkItemChanges, type WorkItemChange }

const listeners = new Set<(change: WorkItemChange) => void>()
let pendingChange: WorkItemChange | undefined
let scheduledFlush = false
let stopSyncListener: (() => void) | undefined

function enqueueChange(change: WorkItemChange) {
  pendingChange = mergeWorkItemChanges(pendingChange, change)
  if (scheduledFlush) return
  scheduledFlush = true
  queueMicrotask(() => {
    const batch = pendingChange
    pendingChange = undefined
    scheduledFlush = false
    if (!batch) return
    for (const listener of listeners) listener(batch)
  })
}

export function notifyWorkItemsChanged(change: WorkItemChange = {}) {
  enqueueChange(change)
}

/** Calls `listener` after the app itself created or saved a Work Item, coalescing bursts. */
export function useOwnWorkItemChanges(listener: (change: WorkItemChange) => void) {
  const onChange = useEffectEvent(listener)
  useEffect(() => {
    const call = (change: WorkItemChange) => onChange(change)
    listeners.add(call)
    if (!stopSyncListener) {
      stopSyncListener = window.desktop.on('workItems.sync.changed', (event) => enqueueChange(event))
    }
    return () => {
      listeners.delete(call)
      if (listeners.size === 0) {
        stopSyncListener?.()
        stopSyncListener = undefined
      }
    }
  }, [])
}

/**
 * Whether outside changes can change what the Work Items are: those to
 * `.project-manager.json`, whose `repos` list says which folders' Work Items
 * count (Work Item 135), with their backends and States. Changes made in the
 * app arrive through `useOwnWorkItemChanges`.
 */
export function concernWorkItems(paths: string[]): boolean {
  return paths.includes(WORKSPACE_SETTINGS_FILE)
}

/** Every Work Item, checked, kept current with changes from the app and from outside it, plus any load error (such as an unavailable database). */
export function useWorkItemsState(): { items: CheckedWorkItem[] | null; error: string | null } {
  const [state, setState] = useState<{ items: CheckedWorkItem[] | null; error: string | null }>({ items: null, error: null })
  const [refresh] = useState(() =>
    latestOnly(() =>
      window.desktop.workItems.list().then(
        (items) => setState({ items, error: null }),
        (error: unknown) => setState({ items: [], error: messageOf(error) }),
      ),
    ),
  )
  useEffect(() => {
    refresh()
    window.addEventListener('focus', refresh)
    return () => window.removeEventListener('focus', refresh)
  }, [refresh])
  useWorkspaceChanges((paths) => {
    if (concernWorkItems(paths)) refresh()
  })
  useOwnWorkItemChanges(refresh)
  return state
}

/** Every Work Item, checked, kept current with changes from the app and from outside it. Null until first read. */
export function useWorkItems(): CheckedWorkItem[] | null {
  return useWorkItemsState().items
}

const UNREAD_STATE_SOURCES = stateSources(DEFAULT_STATES)

/**
 * Where each Repo's States come from (ADR 0009), kept current with changes to
 * `.project-manager.json`. Every Repo has the default States until first read.
 */
export function useStateSources(): StateSources {
  return useReadStateSources() ?? UNREAD_STATE_SOURCES
}

/** As `useStateSources`, but null until first read, for a view that mustn't offer the default States in the meantime (a Board page in Settings). */
export function useReadStateSources(): StateSources | null {
  const [states, setStates] = useState<StateSources | null>(null)
  const [refresh] = useState(() => latestOnly(() => window.desktop.workItems.stateSources().then(setStates, () => {})))
  useEffect(() => {
    refresh()
    window.addEventListener('focus', refresh)
    return () => window.removeEventListener('focus', refresh)
  }, [refresh])
  useWorkspaceChanges((paths) => {
    if (concernWorkItems(paths)) refresh()
  })
  useOwnWorkItemChanges(refresh)
  return states
}

export { workItemLabel }
