import { open, readFile, stat } from 'node:fs/promises'
import type { DesktopApi } from '../../shared/api'
import { EMPTY_CANVAS } from '../blankCanvas'
import { BLANK_SPREADSHEET } from '../blankSpreadsheet'
import type { CanvasDrawing } from '../drawCanvas'
import { nodeFs, pathInside } from '../fileSystem'
import { stemFromTitle, UNTITLED_CANVAS, UNTITLED_NOTE, UNTITLED_SPREADSHEET } from '../noteNames'
import { workItemRepoOf } from '../../shared/workItems'
import { classify, NO_REPOS, repoPredicate } from '../workspaceTree'
import type { BackendContext, WindowContext } from './context'

const MAX_RECENT_FILES = 10

type RecentKind = 'note' | 'canvas'
const RECENT_KEYS = { note: 'recentNotes', canvas: 'recentCanvases' } as const

/**
 * Makes a file named after `title` with `extension`, or `fallback` when nothing usable is left of it,
 * adding " 2", " 3"… when the name is taken. The file is created exclusively, so an existing
 * file (whatever its case, on a case-insensitive disk) is never overwritten.
 */
async function createNamed(
  shared: BackendContext,
  root: string,
  title: string,
  extension: string,
  content: string | Uint8Array,
  fallback: string,
): Promise<string> {
  const stem = stemFromTitle(title) || fallback
  for (let n = 1; ; n++) {
    const path = `${n === 1 ? stem : `${stem} ${n}`}${extension}`
    if (await existsIgnoringCase(shared, root, path)) continue
    try {
      const file = await open(pathInside(root, path), 'wx')
      try {
        await file.writeFile(content)
      } finally {
        await file.close()
      }
      return path
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== 'EEXIST') throw error
    }
  }
}

/** Whether a root-level file exists under any case, so `plan.md` never sits beside `Plan.md` (Windows and macOS disks ignore case). */
async function existsIgnoringCase(shared: BackendContext, root: string, name: string): Promise<boolean> {
  const readdir = shared.options.fs?.readdir ?? nodeFs.readdir
  const names = await readdir(root)
  return names.some((existing) => existing.toString().toLowerCase() === name.toLowerCase())
}

/** Remembers a note or canvas as opened, for the New tab page's recent lists. Other files aren't remembered. */
async function rememberOpened(shared: BackendContext, root: string, path: string, kind: RecentKind) {
  // A Repo's Work Item is not a note: only finding the Repos tells them apart.
  const isRepo = workItemRepoOf(path) ? await repoPredicate(root, shared.options) : NO_REPOS
  if (classify(path, isRepo) !== kind) return
  const key = RECENT_KEYS[kind]
  await shared.store.update((state) => ({
    ...state,
    [key]: {
      ...state[key],
      [root]: [path, ...(state[key][root] ?? []).filter((p) => p !== path)].slice(0, MAX_RECENT_FILES),
    },
  }))
}

/** Recent notes or canvases still on disk; one deleted or moved since simply drops out. */
async function recentlyOpened(shared: BackendContext, root: string, kind: RecentKind): Promise<string[]> {
  const paths = (await shared.store.load())[RECENT_KEYS[kind]][root] ?? []
  const exists = await Promise.all(paths.map((path) => stat(pathInside(root, path)).then((s) => s.isFile(), () => false)))
  return paths.filter((_, i) => exists[i])
}

/** Notes and canvases share one shape: create from a title, remember as opened, list the recent ones. */
function namedFilesApi(
  { shared, root }: WindowContext,
  kind: RecentKind,
  extension: string,
  content: string,
  fallback: string,
): DesktopApi['notes'] {
  return {
    create: async (title) => {
      const workspaceRoot = root()
      const path = await createNamed(shared, workspaceRoot, title, extension, content, fallback)
      await rememberOpened(shared, workspaceRoot, path, kind)
      return { path }
    },
    markOpened: async (path) => {
      const workspaceRoot = root()
      pathInside(workspaceRoot, path)
      await rememberOpened(shared, workspaceRoot, path, kind)
    },
    recent: () => recentlyOpened(shared, root(), kind),
  }
}

export function notesApi(context: WindowContext): DesktopApi['notes'] {
  return namedFilesApi(context, 'note', '.md', '', UNTITLED_NOTE)
}

export function canvasesApi(context: WindowContext, drawing: CanvasDrawing): DesktopApi['canvases'] {
  return {
    ...namedFilesApi(context, 'canvas', '.excalidraw', EMPTY_CANVAS, UNTITLED_CANVAS),
    drawn: async (requestId, result) => drawing.drawn(context.windowId, requestId, result),
  }
}

/** New spreadsheet: an `Untitled spreadsheet.xlsx` in the Workspace root, where New canvas puts its canvases, never over an existing file. */
export function spreadsheetsApi({ shared, root }: WindowContext): DesktopApi['spreadsheets'] {
  return {
    create: async () => ({ path: await createNamed(shared, root(), '', '.xlsx', await readFile(BLANK_SPREADSHEET), UNTITLED_SPREADSHEET) }),
  }
}
