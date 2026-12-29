import { useEffect, useRef, useState } from 'react'
import { useOwnWorkItemChanges } from '../workItems/useWorkItems'
import { latestOnly, useWorkspaceChanges } from '../workspaceChanges'

/**
 * The tags in use in the Workspace, most used first, for the editor's `#`
 * suggestions (Work Item 212). A ref, since the editor keeps the extension it
 * was created with; it refreshes on outside changes, on Work Item changes and
 * when the window regains focus, as wiki link targets do.
 */
export function useTagSuggestions() {
  const tags = useRef<readonly string[]>([])
  const [load] = useState(() =>
    latestOnly(() =>
      window.desktop.search.tags().then(
        (found) => {
          tags.current = [...found].sort((a, b) => b.notes - a.notes || a.tag.localeCompare(b.tag)).map((t) => t.tag)
        },
        () => {},
      ),
    ),
  )
  useWorkspaceChanges(load)
  useOwnWorkItemChanges(load)
  useEffect(() => {
    load()
    window.addEventListener('focus', load)
    return () => window.removeEventListener('focus', load)
  }, [load])
  return tags
}
