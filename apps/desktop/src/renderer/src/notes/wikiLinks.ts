import type { WikiTarget } from '@pm/editor-ui/editor'
import type { DockviewApi } from 'dockview-react'
import { useEffect, useState } from 'react'
import type { LinkTarget } from '../../../shared/api'
import { openItem } from '../shell/tabs'
import { useOwnWorkItemChanges } from '../workItems/useWorkItems'
import { latestOnly, useWorkspaceChanges } from '../workspaceChanges'

/** The name the editor shows for a link, `[[research/fonts.md]]` → `fonts`; autocomplete must match it so no alias is written. */
function linkText(path: string): string {
  return (path.split('/').pop() ?? path).replace(/\.(md|markdown|mdown)$/i, '')
}

/** A link target as the editor's autocomplete wants it: it writes `target`, the Workspace-relative path with extension (#11). */
const toWikiTarget = ({ path }: LinkTarget): WikiTarget => ({ path, target: path, title: linkText(path) })

/**
 * Opens a resolved link: notes, canvases, Work Items, PDFs and Spreadsheets in
 * a tab, through the same rule as the Explorer (so each gets its module once
 * it exists); images and every other file in VS Code. `toSide` for ⌘-click (Ctrl-click on Windows).
 */
export async function openLinkTarget(shell: DockviewApi, found: LinkTarget, { toSide = false } = {}) {
  if (found.kind === 'note' || found.kind === 'canvas' || found.kind === 'workItem' || found.kind === 'pdf' || found.kind === 'spreadsheet') {
    openItem(shell, { kind: found.kind, path: found.path }, { toSide })
  } else {
    await window.desktop.workspace.openInVSCode(found.path)
  }
}

/**
 * Wiki link autocomplete targets, and a link opener. The targets refresh on
 * outside changes, on Work Item changes and when the window regains focus (the
 * app's own new notes aren't reported as outside changes).
 */
export function useWikiLinks(shell: DockviewApi, onProblem: (message: string) => void, from?: () => string) {
  const [targets, setTargets] = useState<WikiTarget[]>([])
  const [load] = useState(() =>
    latestOnly(() =>
      window.desktop.links.targets().then(
        (found) => setTargets(found.map(toWikiTarget)),
        () => {},
      ),
    ),
  )
  useWorkspaceChanges(load)
  // Work Items are in the database, so their changes are no file's.
  useOwnWorkItemChanges(load)

  useEffect(() => {
    load()
    window.addEventListener('focus', load)
    return () => window.removeEventListener('focus', load)
  }, [load])

  async function open(target: string) {
    // A bare `[[12]]` is the Work Item #12 of the linking file's own Repo.
    const found = await window.desktop.links.resolve(target, from?.())
    if (found) await openLinkTarget(shell, found)
    else onProblem(`No file matches [[${target}]]`)
  }

  return { targets, open }
}
