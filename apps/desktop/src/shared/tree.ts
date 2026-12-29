import type { TreeFile, TreeFolder } from './api'
import { WORK_ITEMS_FOLDER } from './workItems'

/** Which kind of Spreadsheet a file is by its extension, case ignored: an .xlsx workbook or a .csv; null for any other file. */
export function spreadsheetFormat(path: string): 'xlsx' | 'csv' | null {
  const match = /\.(xlsx|csv)$/i.exec(path)
  return match ? (match[1]!.toLowerCase() as 'xlsx' | 'csv') : null
}

/** Every file in a Workspace tree (or one of its folders), in tree order, folders left out. */
export function filesIn(folder: TreeFolder): TreeFile[] {
  return folder.children.flatMap((node) => (node.kind === 'folder' ? filesIn(node) : [node]))
}

/**
 * The root folder that holds a Workspace's own Notes, which the tree keeps
 * even while it is empty, so a new Note has somewhere to go.
 */
export const NOTES_FOLDER = 'notes'

/** A tree without its `work-items/` folder, if it has one directly inside: Work Items have a view of their own (Work Item 140). */
export function withoutWorkItemsFolder(folder: TreeFolder): TreeFolder {
  return { ...folder, children: folder.children.filter((node) => !(node.kind === 'folder' && node.name === WORK_ITEMS_FOLDER)) }
}

/**
 * What the Files tree shows of the home repo (Work Item 181): every file the
 * app opens, in the folders they sit in, but not `work-items/` and not the
 * Repos' folders (`repoPaths`), which are roots of their own with their own
 * ignore rules.
 */
export function homeFilesTree(tree: TreeFolder, repoPaths: readonly string[] = []): TreeFolder {
  const home = withoutWorkItemsFolder(tree)
  return { ...home, children: home.children.filter((node) => !(node.kind === 'folder' && repoPaths.includes(node.path))) }
}

/** Whether a drop into `folder` is refused because it is a `work-items/` folder: a note moved in would become a Work Item. */
export function holdsWorkItems(folder: string, repoPaths: readonly string[] = []): boolean {
  return folder === WORK_ITEMS_FOLDER || repoPaths.some((repo) => folder === `${repo}/${WORK_ITEMS_FOLDER}`)
}

/** Whether `path` is `folder` itself or somewhere inside it. */
export function isWithin(path: string, folder: string): boolean {
  return path === folder || path.startsWith(`${folder}/`)
}
