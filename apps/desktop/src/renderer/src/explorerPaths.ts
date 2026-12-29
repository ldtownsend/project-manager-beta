// Where the Explorer's renames and moves send a file or folder. Pure, so the unit tests reach it.

import { isWithin } from '../../shared/tree'

/** The extensions a rename in the Explorer keeps: of the files it renames. */
const KEPT_EXTENSION = /\.(md|excalidraw|pdf|xlsx|csv)$/i

/** Where a file goes when renamed to `name` in its own folder; the extension is kept. */
export function renamedPath(path: string, name: string): string {
  const slash = path.lastIndexOf('/')
  const extension = KEPT_EXTENSION.exec(path)?.[0] ?? ''
  return `${path.slice(0, slash + 1)}${name.trim()}${extension}`
}

/** The part of a file's name a rename changes: all but the extension it keeps. */
export function editableName(name: string): string {
  return name.replace(KEPT_EXTENSION, '')
}

/** Where a folder goes when renamed to `name` beside its siblings: all of its name changes, a dot in it included. */
export function renamedFolderPath(path: string, name: string): string {
  return `${path.slice(0, path.lastIndexOf('/') + 1)}${name.trim()}`
}

/** Where `path` is once `from`, a file or folder, has moved to `to`: moved along when it is `from` or inside it, else unchanged. */
export function pathAfterMove(path: string, from: string, to: string): string {
  return isWithin(path, from) ? `${to}${path.slice(from.length)}` : path
}

/** Where a file or folder goes when moved into `folder` (`''` for the Workspace root), keeping its name. */
export function movedPath(path: string, folder: string): string {
  const name = path.split('/').pop() ?? path
  return folder ? `${folder}/${name}` : name
}
