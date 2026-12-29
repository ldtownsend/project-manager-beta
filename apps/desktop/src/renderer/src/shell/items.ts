import { idFromFileName, workItemKey, workItemRepoOf } from '../../../shared/workItems'
import type { ChatBackendId, TreeFileKind } from '../../../shared/api'
import type { SavedBoardView } from '../../../shared/board'
import type { CalendarView } from '../../../shared/calendar'
import type { SettingsSectionId } from '../settings/sections'
import type { WorkItemHistory } from './workItemHistory'

/** A Workspace file a tab can hold. */
export interface FileItem {
  kind: TreeFileKind
  /** Workspace-relative path with `/` separators. */
  path: string
}

/** A Terminal: the real interactive `claude`, a Session of its own. Its id names its process to the main process. */
export interface TerminalItem {
  kind: 'terminal'
  id: string
  /** The folder its claude runs in, Workspace-relative: a Repo. Missing for the Workspace root (Work Item 61). */
  cwd?: string
}

/** A Chat: Claude Code through the Agent SDK or T3, a Session of its own. Its id names its Session to the main process. */
export interface ChatItem {
  kind: 'chat'
  id: string
  /** Claude Code's id for the Session, once it has one: a restored or reopened Chat resumes it. */
  sessionId?: string
  /** What its Session is on, which carries it on whichever Settings has by then (Work Item 269). Missing in a tab saved before there were two: the Agent SDK. */
  backend?: ChatBackendId
  /** The folder its Sessions run in, Workspace-relative: a Repo. Missing for the Workspace root (Work Item 61). */
  cwd?: string
}

/** A Board tab. Each has an id of its own, since several can be open, each with its own view. */
export interface BoardItem {
  kind: 'board'
  id: string
}

/**
 * A Browser Tab (Work Item 29): a web page in the app's own Chromium. Each has
 * an id of its own, since several may show one page. `url` follows the page
 * as it navigates, so a restored tab comes back where it was left.
 */
export interface BrowserItem {
  kind: 'browser'
  id: string
  /** The page's URL; `''` for a Browser Tab with no page yet. */
  url: string
}

/** A Calendar tab (Work Item 46). Like a Board, each has an id of its own and keeps its own view. */
export interface CalendarItem {
  kind: 'calendar'
  id: string
}

/**
 * The Settings Tab (Work Item 157, Epic 153): one per window. `section` is the
 * section it shows, so a saved layout restores it there and a notice elsewhere
 * can open Settings on the section it means.
 */
export interface SettingsItem {
  kind: 'settings'
  id: string
  section: SettingsSectionId
}

/** Something a tab can hold. */
export type OpenableItem = FileItem | TerminalItem | ChatItem | BoardItem | BrowserItem | CalendarItem | SettingsItem

/** The Settings Tab, on `section`. Opened through `openItem`, it goes to the one already open instead, switched to `section`. */
export function newSettingsItem(section: SettingsSectionId = 'general'): SettingsItem {
  return { kind: 'settings', id: crypto.randomUUID(), section }
}

/** A new Calendar tab. Opened through `openItem`, it goes to the latest Calendar tab instead, if one is open. */
export function newCalendarItem(): CalendarItem {
  return { kind: 'calendar', id: crypto.randomUUID() }
}

/** A new Browser Tab, on `url` or waiting for one. */
export function newBrowserItem(url = ''): BrowserItem {
  return { kind: 'browser', id: crypto.randomUUID(), url }
}

/** A new Terminal, in a Repo (`cwd`, Workspace-relative) or the Workspace root. */
export function newTerminalItem(cwd = ''): TerminalItem {
  return { kind: 'terminal', id: crypto.randomUUID(), ...(cwd ? { cwd } : {}) }
}

/** A new Board tab. Opened through `openItem`, it goes to the latest Board tab instead, if one is open. */
export function newBoardItem(): BoardItem {
  return { kind: 'board', id: crypto.randomUUID() }
}

/** A new Chat; given a past Session, it carries on that Session. In a Repo (`cwd`, Workspace-relative) or the Workspace root. */
export function newChatItem(session?: { id: string; backend: ChatBackendId }, cwd = ''): ChatItem {
  return { kind: 'chat', id: crypto.randomUUID(), ...(session ? { sessionId: session.id, backend: session.backend } : {}), ...(cwd ? { cwd } : {}) }
}

/** Identifies an item among open tabs: a file by its path, a Terminal, Chat or Board by its id. */
export function itemKey(item: OpenableItem): string {
  if (item.kind === 'workItem') {
    const id = idFromFileName(item.path)
    if (id !== null) return 'workItem:' + workItemKey(workItemRepoOf(item.path) ?? '', id)
  }
  return 'id' in item ? `${item.kind}:${item.id}` : `${item.kind}:${item.path}`
}

/** The params every panel is saved with. A New tab page has no item. */
export interface PanelParams {
  item?: OpenableItem
  /** A Board tab's Queue, level and filters; missing parts take their defaults. */
  board?: SavedBoardView
  /** A Calendar tab's mode and legend toggles; missing parts take their defaults. */
  calendar?: Partial<CalendarView>
  /**
   * A Preview tab, as VS Code's: opened by a single click, its title in italics,
   * and given up to the next Preview opened in its Tab group. A double-click, an
   * edit, or a double-click on the tab itself keeps it.
   */
  preview?: true
  /** A Work Item tab: the Work Items it showed before and after this one (Work Item 189). */
  workItemHistory?: WorkItemHistory
  /** A Work Item tab: counts the Work Items it has gone to, so each opens in an editor of its own. A rename keeps it. */
  visit?: number
  /** End-to-end tests only: the tab throws this message while it renders, to show its error boundary. */
  failForTests?: string
}

/** The drag type the Explorer puts on an item, so the tab area knows it can take it. */
export const ITEM_DRAG_TYPE = 'application/x-pm-item'

/**
 * The drag type on a folder dragged in the Files tree (Work Item 182): its
 * path. Not `ITEM_DRAG_TYPE`, since no tab can hold a folder.
 */
export const FOLDER_DRAG_TYPE = 'application/x-pm-folder'

/**
 * Also on a dragged Work Item (from the Board or the Explorer): its path. A
 * drag's types can be read while it's still over a target, so a Chat knows a
 * Work Item is coming and can take the drop as a Context chip (#45).
 */
export const WORK_ITEM_DRAG_TYPE = 'application/x-pm-work-item'

/** A file's name as the app shows it: notes and Work Items drop `.md`; canvases drop `.excalidraw`; PDFs drop `.pdf`. */
export function displayName(fileName: string): string {
  return fileName.replace(/\.(md|excalidraw|pdf)$/i, '')
}

export function fileTitle(item: FileItem): string {
  return displayName(item.path.split('/').pop() ?? item.path)
}

export function sameItem(a: OpenableItem | undefined, b: OpenableItem): boolean {
  return a !== undefined && itemKey(a) === itemKey(b)
}

/** Reads an item off a drop; null when the drag carried something else. */
export function readDraggedItem(data: DataTransfer | null): OpenableItem | null {
  const raw = data?.getData(ITEM_DRAG_TYPE)
  if (!raw) return null
  try {
    const parsed = JSON.parse(raw) as Partial<FileItem>
    return typeof parsed.path === 'string' && typeof parsed.kind === 'string' ? (parsed as FileItem) : null
  } catch {
    return null
  }
}
