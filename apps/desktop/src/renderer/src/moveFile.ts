import type { DockviewApi } from 'dockview-react'
import { closeFileTabs, followMove } from './shell/tabs'
import type { TreeFileKind } from '../../shared/api'
import { announceChanges } from './workspaceChanges'

/**
 * Renames or moves a note or canvas the app's way (#34): the main process
 * moves it with its `.assets` folder and rewrites links to it; then its open
 * tabs follow it, and the tabs and views of every rewritten file reload, as
 * after an outside change. A folder's files, and their tabs, go with it (Work
 * Item 182). Rejects, changing nothing, when the name is taken.
 */
export async function moveWorkspaceFile(tabArea: DockviewApi | null, from: string, to: string): Promise<void> {
  const { path, rewritten } = await window.desktop.workspace.move(from, to)
  if (tabArea) followMove(tabArea, from, path)
  announceChanges([path, ...rewritten.filter((p) => p !== path)])
}

/**
 * Deletes a note, canvas, PDF, Spreadsheet or folder the app's way: the main process
 * moves it and its `.assets` folder to the OS trash; then its open tabs close
 * and the Explorer reads the tree again. Rejects, changing nothing, when it
 * can't be trashed.
 */
export async function deleteWorkspaceFile(tabArea: DockviewApi | null, path: string): Promise<void> {
  await window.desktop.workspace.delete(path)
  if (tabArea) closeFileTabs(tabArea, path)
  announceChanges([path])
}

/** Makes a file or folder in `folder` (Work Item 183), and has the Explorer read the tree again. Rejects, making nothing, when it can't. */
export async function createWorkspaceItem(folder: string, name: string, kind: 'file' | 'folder'): Promise<{ path: string; kind: TreeFileKind | null }> {
  const made = await window.desktop.workspace.create(folder, name, kind)
  announceChanges([made.path])
  return made
}

/** Duplicates a file or folder into `folder` (Work Item 183), and has the Explorer read the tree again. */
export async function copyWorkspaceItem(from: string, folder: string): Promise<void> {
  const { path } = await window.desktop.workspace.copy(from, folder)
  announceChanges([path])
}
