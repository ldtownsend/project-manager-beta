import type { DockviewApi } from 'dockview-react'
import type { TreeFolder } from '../../../shared/api'
import { newBoardItem, newChatItem, newTerminalItem } from './items'
import { itemPanel, newTabPanel } from './tabs'

/**
 * The layout a Workspace opens with when nothing is saved for it (story 7): a
 * note and the Board on the left, a Chat above a Terminal on the right, so
 * every module is in view from the start. After that it's saved like any other.
 *
 * The note is one already in the Workspace, since opening a folder must write
 * nothing into it; with no notes, a New tab page holds its place.
 */
export async function openFirstLaunchLayout(api: DockviewApi) {
  const notePath = await noteToShow().catch(() => undefined)
  // The user may have opened something meanwhile; then the tab area is theirs.
  if (api.panels.length > 0) return

  const note = api.addPanel(notePath ? itemPanel(api, { kind: 'note', path: notePath }) : newTabPanel())
  api.addPanel({ ...itemPanel(api, newBoardItem()), position: { referenceGroup: note.group }, inactive: true })
  const chat = api.addPanel({ ...itemPanel(api, newChatItem()), position: { referenceGroup: note.group, direction: 'right' } })
  api.addPanel({ ...itemPanel(api, newTerminalItem()), position: { referenceGroup: chat.group, direction: 'below' } })
  note.api.setActive()
}

/** The note opened last in this Workspace, else its first note, top-level ones first. */
async function noteToShow(): Promise<string | undefined> {
  const [recent] = await window.desktop.notes.recent()
  return recent ?? firstNote(await window.desktop.workspace.tree())
}

function firstNote(root: TreeFolder): string | undefined {
  // Breadth first, so a note at the top of the Workspace wins over one deep in a folder.
  const queue: TreeFolder[] = [root]
  for (let folder = queue.shift(); folder; folder = queue.shift()) {
    for (const child of folder.children) {
      if (child.kind === 'note') return child.path
      if (child.kind === 'folder') queue.push(child)
    }
  }
  return undefined
}
