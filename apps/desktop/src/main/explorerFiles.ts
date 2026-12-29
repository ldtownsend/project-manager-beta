import { constants } from 'node:fs'
import { copyFile, cp, mkdir, readFile, stat, writeFile } from 'node:fs/promises'
import { posix } from 'node:path'
import { isWithin } from '../shared/tree'
import { EMPTY_CANVAS } from './blankCanvas'
import { BLANK_SPREADSHEET } from './blankSpreadsheet'
import { pathInside } from './fileSystem'
import { assetsFolderOf, rewriteAssetLinks } from './images'

// What the Files tree's right-click menu makes on disk (Work Item 183): a new
// file or folder, and the copy that Copy then Paste leaves. Nothing here ever
// writes over what is already there. Moves are in `moves.ts`.

const full = (root: string, path: string) => (path === '' ? root : pathInside(root, path))
const exists = (path: string) => stat(path).then(() => true, () => false)

/** A name typed for a new file or folder, trimmed; throws why it can't be used. */
function checkName(typed: string): string {
  const name = typed.trim()
  if (!name) throw new Error('A name is needed')
  if (/[/\\]/.test(name)) throw new Error('A name can’t contain / or \\')
  if (name.startsWith('.')) throw new Error('A name can’t start with a dot: the Explorer hides those')
  return name
}

/** The extension at the end of a typed name. `v1.0` and `Lunch w. Bob` have none: a letter must follow the dot, and no space. */
const EXTENSION = /\.[a-z][a-z0-9]*$/i

/** What a new, empty file of each kind the app edits holds, by its extension. */
const NEW_FILE_CONTENT: Record<string, () => Promise<string | Uint8Array>> = {
  '.md': async () => '',
  '.csv': async () => '',
  '.excalidraw': async () => EMPTY_CANVAS,
  '.xlsx': () => readFile(BLANK_SPREADSHEET),
}

async function orTaken<T>(path: string, make: Promise<T>): Promise<T> {
  return make.catch((error: NodeJS.ErrnoException) => {
    throw error.code === 'EEXIST' ? new Error(`${path} already exists`) : error
  })
}

/** Makes a new file named `typed` in `folder`, `.md` when it has no extension; answers its path. Refuses a kind the app can't make, since the tree wouldn't show it. */
export async function newFileIn(root: string, folder: string, typed: string): Promise<string> {
  const name = checkName(typed)
  const extension = EXTENSION.exec(name)?.[0].toLowerCase()
  const content = NEW_FILE_CONTENT[extension ?? '.md']
  if (!content) throw new Error(`The app can't make a ${extension} file: use .md, .excalidraw, .xlsx or .csv`)
  const path = posix.join(folder, extension ? name : `${name}.md`)
  await orTaken(path, writeFile(full(root, path), await content(), { flag: 'wx' }))
  return path
}

/** Makes an empty folder named `typed` in `folder`; answers its path. */
export async function newFolderIn(root: string, folder: string, typed: string): Promise<string> {
  const path = posix.join(folder, checkName(typed))
  await orTaken(path, mkdir(full(root, path)))
  return path
}

/** The nth name to try for a copy: `fonts.md`, `fonts copy.md`, `fonts copy 2.md`…; a folder's whole name comes before `copy`. */
export function copyName(name: string, isFolder: boolean, n: number): string {
  if (n === 0) return name
  const extension = isFolder ? '' : posix.extname(name)
  return `${name.slice(0, name.length - extension.length)} copy${n === 1 ? '' : ` ${n}`}${extension}`
}

/**
 * Duplicates a file, with its `.assets` folder, or a folder with everything in
 * it, into `folder`, adding `copy` to the name when it is taken; answers the
 * copy's path. The images in a renamed copy of a note are its own copies.
 * Links to and in the original are left as they are.
 */
export async function copyInto(root: string, from: string, folder: string): Promise<string> {
  const source = await stat(full(root, from)).catch(() => null)
  if (!source || !(source.isFile() || source.isDirectory())) throw new Error(`${from} no longer exists`)
  const isFolder = source.isDirectory()
  if (isFolder && isWithin(folder, from)) throw new Error(`${from} can't be copied into itself`)
  const assets = assetsFolderOf(from)
  const hasAssets = !isFolder && (await exists(full(root, assets)))

  for (let n = 0; ; n++) {
    const to = posix.join(folder, copyName(posix.basename(from), isFolder, n))
    const target = full(root, to)
    if ((await exists(target)) || (hasAssets && (await exists(full(root, assetsFolderOf(to)))))) continue
    if (isFolder) {
      await cp(full(root, from), target, { recursive: true, force: false, errorOnExist: true, verbatimSymlinks: true })
      return to
    }
    try {
      await copyFile(full(root, from), target, constants.COPYFILE_EXCL)
    } catch (error) {
      // Made by someone else since it was looked for.
      if ((error as NodeJS.ErrnoException).code === 'EEXIST') continue
      throw error
    }
    if (hasAssets) {
      await cp(full(root, assets), full(root, assetsFolderOf(to)), { recursive: true, force: false, errorOnExist: true })
      const text = await readFile(target, 'utf8')
      const linked = rewriteAssetLinks(text, from, to)
      if (linked !== text) await writeFile(target, linked)
    }
    return to
  }
}
