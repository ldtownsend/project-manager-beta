import { useEffect, useEffectEvent } from 'react'

const announced = new Set<(paths: string[]) => void>()

/**
 * Tells every view that the app itself changed these files behind it, as a
 * rename's link rewriting does, so open tabs and the Explorer pick it up as
 * they would an outside change. The main process never reports its own writes.
 */
export function announceChanges(paths: string[]) {
  for (const listener of announced) listener(paths)
}

/**
 * Calls `listener` with the Workspace-relative paths that something outside
 * the app (Claude, an editor, git, a sync tool) added, changed, removed or
 * renamed, or that the app announced it changed behind open views. The
 * listener may change between renders without resubscribing.
 */
export function useWorkspaceChanges(listener: (paths: string[]) => void) {
  const onChange = useEffectEvent(listener)
  useEffect(() => {
    const local = (paths: string[]) => onChange(paths)
    announced.add(local)
    const stop = window.desktop.on('workspace.changed', ({ paths }) => onChange(paths))
    return () => {
      announced.delete(local)
      stop()
    }
  }, [])
}

/** Whether a change to `paths` concerns `path`: the file itself, or a folder holding it. */
export function touches(paths: string[], path: string): boolean {
  return paths.some((changed) => changed === path || path.startsWith(`${changed}/`))
}

/**
 * Runs `task` now, or once more after the run in progress if one is, so a
 * burst of changes always ends with a run that saw the last of them.
 */
export function latestOnly(task: () => Promise<void>): () => void {
  let running = false
  let again = false
  const run = () => {
    if (running) {
      again = true
      return
    }
    running = true
    void task().finally(() => {
      running = false
      if (again) {
        again = false
        run()
      }
    })
  }
  return run
}
