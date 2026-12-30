// The typed preload API: the only way the renderer reaches the main process.
// Every value crossing it must be plain, serialisable data, so the same API
// could later run over a WebSocket.

import type { AdoProject, AdoResult, AdoScope, AzDeviceCode, AzHealth, AzSignInOutcome, SyncStatus } from './ado'
import type { BoardMove, QueueRankMove } from './boardMoves'
import { DEFAULT_CLOCK_SETTINGS, type ClockSettings } from './clock'
import type { CalendarAccount, CalendarFeed, SecretsInfo, AccountStatus } from './calendarAccounts'
import type { Connection, ConnectionActionResult, ConnectionInput, ConnectionSave, ConnectionStatus } from './connections'
import type { WorkItemDate } from './calendarMoves'
import type { DrawCall } from './drawCanvas'
import type { AzureSpeechInput, AzureSpeechSave, ReadAloudEngine, ReadAloudSettings, SpeechResult, VoicesResult } from './readAloud'
import type { SearchMatch } from './search'
import type { T3Status } from './t3'
import type { TagCount } from './tags'
import type { AdoDefaults, RepoWorkItemsConfig, WorkItemsSettings } from './workItemsBackend'
import type { BoardSettingsByRepo, BoardSettingsChange } from './boardSettings'
import type { Queue, State, StateSources, WorkItem, WorkItemSections, WorkItemType, WorkspaceState, WorkspaceStates, ValidWorkItem } from './workItems'

export interface WorkspaceInfo {
  /** Absolute path of the Workspace folder. */
  path: string
  /** The folder's name, shown in the status bar and window title. */
  name: string
}

export interface RecentWorkspace extends WorkspaceInfo {
  /** ISO 8601 time this Workspace was last opened. */
  lastOpened: string
}

export type OpenResult =
  | { status: 'opened'; workspace: WorkspaceInfo }
  | { status: 'openedInOtherWindow'; workspace: WorkspaceInfo }
  | { status: 'cancelled' }
  | { status: 'notFound'; path: string }

/** `spreadsheet`: an `.xlsx` or `.csv` file (Work Item 75). */
export type TreeFileKind = 'note' | 'canvas' | 'workItem' | 'pdf' | 'spreadsheet'

/**
 * The session every Browser Tab's page lives in (Work Item 29): one set of
 * cookies and sign-ins, kept across relaunches, apart from the app's own page.
 * Named here so the main process (which enforces it) and the renderer (which
 * asks for it) agree, and so a later calendar can share the sign-in.
 */
export const BROWSER_PARTITION = 'persist:browser'

export interface TreeFile {
  kind: TreeFileKind
  name: string
  /** Workspace-relative path with `/` separators. */
  path: string
}

/**
 * A Repo: a folder one level below the Workspace root with its own `.git`
 * (docs/specs/home-repo.md, "How Repos are found").
 */
/** The per-Workspace settings file at the Workspace root, which lists its Repos (Work Item 135). */
export const WORKSPACE_SETTINGS_FILE = '.project-manager.json'

/**
 * A folder one level below the Workspace root with its own `.git`, offered in
 * Settings as a Repo to check (Work Item 135). Only a checked one is a Repo.
 */
export interface RepoCandidate {
  /** Its folder name, which is also its Workspace-relative path. */
  name: string
  /** Whether `.project-manager.json` lists it in `repos`. */
  checked: boolean
  /** Its one-line description from `repos`, for the AGENTS.md pointer line; `''` when none. */
  about: string
  /** Listed in `repos` but no longer a folder with `.git`: shown so it can be unchecked. */
  missing?: true
  /** Why it isn't a Repo right now: its folder is gone or has no `.git`, or its name is a folder at the root (Work Item 139). */
  problem?: 'not found' | 'name taken'
  /** Added through Settings (Work Item 139), from anywhere on disk; `path` is the folder as the file gives it. */
  added?: true
  path?: string
}

/**
 * One file a Repos change in Settings rewrote a generated block in (Work Item
 * 138): the home repo's `AGENTS.md` pointer lines or its `.gitignore` block.
 * `added` is set the first time, when the file had no markers: the block was
 * appended to it, or the file was created holding it.
 */
export interface GeneratedBlockWrite {
  /** Workspace-relative path: `AGENTS.md` or `.gitignore`. */
  file: string
  added?: 'appended' | 'created'
}

/** A folder picked for Settings' Add a folder… (Work Item 139), before it is added. */
export interface PickedRepoFolder {
  /** The folder as it will be written: absolute, with `~` for the home folder. */
  path: string
  /** Its basename, the name it would get. */
  suggestedName: string
  /** Whether that name is already a folder at the root or an added folder, so another is needed. */
  nameTaken: boolean
  /** Set when the folder has no `.git` of its own, so it can't be added. */
  notRepo?: true
}

/** Whether the New repo… wizard can create a Repo on GitHub (Work Item 207): `gh` installed and signed in. */
export type GitHubReadiness = { ready: true; account: string } | { ready: false; problem: string }

/** What the New repo… wizard starts from (Work Item 207). */
export interface NewRepoDefaults {
  /** Where a new Repo goes unless another folder is chosen: beside the other Repos, with `~` for the home folder. */
  location: string
  github: GitHubReadiness
}

/** A new Repo to make (Work Item 207): `git init` in `<location>/<name>`, and on GitHub too unless `github` is null. */
export interface NewRepoRequest {
  name: string
  /** The folder it goes in: absolute or `~/…`. */
  location: string
  github: { visibility: 'public' | 'private' } | null
}

export interface Repo {
  /** Its folder name. */
  name: string
  /** Workspace-relative path with `/` separators; for now always its name. */
  path: string
  /** The checked-out branch, a short commit id when detached, or null when HEAD can't be read. */
  branch: string | null
  /** The Repo's worktrees that sit inside the Workspace, found from its `.git/worktrees/`. */
  worktrees: RepoWorktree[]
}

/**
 * A Repo with its Explorer tree, a root of the Files tree (Work Items 58,
 * 181). The tree is built under the Repo's own ignore rules, not the home
 * repo's; its root is the Repo folder and its paths stay Workspace-relative.
 */
export interface RepoTree extends Repo {
  tree: TreeFolder
}

/** A git worktree of a Repo, inside the Workspace. Not a Repo itself. */
export interface RepoWorktree {
  /** Workspace-relative path with `/` separators. */
  path: string
  branch: string | null
}

export interface TreeFolder {
  kind: 'folder'
  name: string
  /** Workspace-relative path with `/` separators; `''` for the root. */
  path: string
  children: TreeNode[]
  /** True when the folder couldn't be read in time (for example a cloud-only folder still downloading). */
  unavailable?: true
}

export type TreeNode = TreeFolder | TreeFile

/**
 * What a wiki link points at, and so which module opens it. `other` is a file
 * the app has no module for: it opens in VS Code.
 */
export type LinkTargetKind = TreeFileKind | 'image' | 'other'

export interface LinkTarget {
  kind: LinkTargetKind
  /** Workspace-relative path with `/` separators. */
  path: string
}

/** A Workspace's tabs and splits, saved per Workspace path in `userData`. */
export interface WorkspaceLayout {
  version: 1
  /** dockview's own JSON (`toJSON()`); opaque to the main process. */
  dockview: unknown
  /** True when ⌘B has hidden the Sidebar. */
  sidebarHidden: boolean
  /** The Sidebar sections collapsed from their headers (Work Item 181), by title; none when absent. */
  collapsedSections?: string[]
  /** The Sidebar's width in pixels, dragged from its edge (Work Item 211); the default width when absent. */
  sidebarWidth?: number
}

/** The installed `claude` the Chat runs, as found on `PATH`. */
export type ClaudeCli =
  | { status: 'missing' }
  | {
      status: 'found'
      /** What `claude --version` reports, e.g. `2.1.337`. */
      version: string
      /** The Claude Code version the Agent SDK was built against. */
      sdkVersion: string
      /** True when the installed `claude` is older than `sdkVersion`: a warning, not a refusal. */
      outdated: boolean
      /** True when the user closed the outdated warning for this `version` (Work Item 110); the warning stays off until `claude` changes version. */
      warningDismissed: boolean
    }

/** What finding `claude` on `PATH` says about it, before the stored dismissal that `chat.cli` folds in. */
export type InstalledCli = { status: 'missing' } | Omit<Extract<ClaudeCli, { status: 'found' }>, 'warningDismissed'>

/** A step of a Provider's sign-in, waiting on the user (spec §9). */
export type ProviderSignInStep =
  /** Finish at `url`, a page the app opens. `pasteBack`: it ends on a code, or an address, to paste back. */
  | { type: 'browser'; url: string; pasteBack?: 'code' | 'url' }
  /** Enter `userCode` at `url`. */
  | { type: 'deviceCode'; url: string; userCode: string }
  /** A terminal to answer in: the last of its `output`, and how many characters it has had in all. */
  | { type: 'terminal'; id: string; output: string; offset: number }
  | { type: 'credentials'; fields: { name: string; label: string; secret: boolean }[] }
  /** The computer has no keychain: may the sign-in be kept in a plain file? */
  | { type: 'plaintextStorage' }

/** The user's answer to a step of a sign-in. */
export type ProviderSignInResponse =
  /** `binary`: `data` holds bytes, one to a character. */
  | { type: 'terminal'; data: string; binary?: boolean; size?: { cols: number; rows: number } }
  | { type: 'credentials'; values: Record<string, string> }
  | { type: 'plaintextStorage'; allow: boolean }

/** Whether the Provider a Chat on T3 talks to can take a message, and what would fix it (Work Item 274). */
export interface ProviderState {
  /** `Claude Code`. */
  name: string
  version: string | null
  /** Why it can't take a message; absent once it can. `needs`: the version it must have. */
  notReady?: { reason: 'notInstalled' | 'signedOut' | 'tooOld' | 'other'; message?: string; needs?: string }
  /** The one thing the app can do about it, if any. */
  fix?: 'install' | 'signIn' | 'update'
  /** What the user can do instead: a command to run, or documentation to read. */
  help: { command?: string; url?: string }
  /** The ways to sign in, the default first. */
  methods?: { id: string; name: string }[]
  /** A sign-in under way. */
  signIn?: { phase: 'starting' | 'waiting' | 'verifying'; step?: ProviderSignInStep }
  /** An install or update under way. */
  working?: { fix: 'install' | 'update'; percent?: number }
  /** What went wrong with the last fix. */
  failed?: string
  /** A newer version is out than the one it runs; absent once the user closed the notice for `version` on this machine. */
  older?: { latest: string; canUpdate: boolean }
}

/** How a Chat turn ended. `needsLogin`: `claude` is missing or signed out. */
export type ChatTurnOutcome = 'done' | 'interrupted' | 'needsLogin' | 'failed'

/** What Claude is doing now in a turn, for the Chat's status line (Work Item 102). */
export type ChatActivity = { kind: 'thinking' } | { kind: 'writing' } | { kind: 'tool'; tool: string } | { kind: 'api' }

/** The effort levels Claude Code accepts, lowest first (Work Item 100). */
export const CHAT_EFFORTS = ['low', 'medium', 'high', 'xhigh', 'max'] as const
export type ChatEffort = (typeof CHAT_EFFORTS)[number]

/**
 * The permission modes the Chat offers. Bypass mode isn't one of them (#10). `auto` lets Claude Code's
 * classifier approve safe actions; risky ones still come to the approval dialog.
 */
export type ChatMode = 'default' | 'acceptEdits' | 'plan' | 'auto'

export const CHAT_MODES: readonly ChatMode[] = ['default', 'acceptEdits', 'plan', 'auto']

/**
 * What a new Chat starts with, set in Settings (Work Item 239): its permission mode, and its model and
 * effort, or Claude Code's own when unset. Chats already open keep what they have.
 */
export interface ChatDefaults {
  mode: ChatMode
  /** A model alias or id from Claude Code's list; Claude Code's default when unset. */
  model?: string
  effort?: ChatEffort
}

export const DEFAULT_CHAT_DEFAULTS: ChatDefaults = { mode: 'default' }

/** What can run a Chat (Work Item 263): Claude Code through the Agent SDK, or T3. */
export const CHAT_BACKENDS = ['agentSdk', 't3'] as const
export type ChatBackendId = (typeof CHAT_BACKENDS)[number]
export const DEFAULT_CHAT_BACKEND: ChatBackendId = 'agentSdk'

/**
 * The user's answer to a tool approval. `alwaysAllow`, on the Agent SDK only, also writes the rule to
 * `.claude/settings.local.json`; `allowForSession`, on T3 only, leaves no rule behind (Work Item 271).
 */
export type ApprovalDecision = 'allowOnce' | 'allowForSession' | 'alwaysAllow' | 'deny' | 'denyAndStop'

/** One of the questions Claude asks the user at once (Work Item 271). */
export interface ChatQuestion {
  /** What its answer goes under. */
  id: string
  /** A word or two on what it is about. */
  header: string
  question: string
  /** The answers Claude suggests; the user may always write another. `preview` shows what choosing one would give. */
  options: { label: string; description: string; preview?: string }[]
  /** Whether several of the options may be chosen. */
  multiSelect: boolean
}

/** The answers to a `questionRequest`, by question id: each the labels chosen, and what the user wrote instead or as well. */
export type ChatAnswers = Record<string, string[]>

/** A `/command` the Chat's Session understands, for autocomplete. */
export interface ChatCommand {
  /** Without the leading `/`. */
  name: string
  description: string
  /** E.g. `<file>`; empty when it takes no arguments. */
  argumentHint: string
}

/** The image types Claude reads. */
export const CHAT_IMAGE_TYPES = ['image/png', 'image/jpeg', 'image/gif', 'image/webp'] as const
export type ChatImageType = (typeof CHAT_IMAGE_TYPES)[number]
/** The most base64 one image may be: the Claude API's 5 MB limit. */
export const CHAT_IMAGE_MAX_BASE64 = 5 * 1024 * 1024
/** The most images one message may carry. */
export const CHAT_IMAGE_MAX_COUNT = 20

/** An image pasted or dropped into a Chat message. */
export interface ChatImage {
  mediaType: ChatImageType
  /** The image's bytes as base64, without a `data:` prefix. */
  data: string
}

/** A model the Chat's Session can switch to, as Claude Code lists it. */
export interface ChatModel {
  /** What to switch to: an alias such as `opus`, `default`, or a full model id. */
  value: string
  displayName: string
  description: string
  /** The model id `value` stands for, when it's an alias. */
  resolvedModel?: string
  /** The effort levels the model takes; left out when it has no effort setting (Work Item 100). */
  effortLevels?: ChatEffort[]
}

/** A past Chat Session in this Workspace. */
export interface PastSession {
  id: string
  /** The Session's first prompt. */
  title: string
  /** ISO 8601 time it last changed. */
  lastModified: string
  /** What it runs on, which carries it on. */
  backend: ChatBackendId
}

export type ResumeResult =
  /** The Chat now carries on the Session; `transcript` is what was said so far. */
  | { status: 'resumed'; transcript: ChatEvent[] }
  /** Another Chat has this Session open: a Session belongs to one panel. */
  | { status: 'inUse' }
  /** The Chat started on another backend than the Session's: a new Chat can take it (Work Item 263). */
  | { status: 'otherBackend' }

/**
 * Something on screen attached to a Chat message so the Provider knows what "this" means (#45).
 * Only enough to find the file: the Provider reads it itself. A Work Item's fields
 * are read from its file when the message is sent.
 */
export type ContextChip =
  | { kind: 'note'; path: string; selection?: NoteSelection }
  /** A Work Item, with the text selected in it when a Chat was started from that selection (Work Item 216). */
  | { kind: 'workItem'; path: string; selection?: NoteSelection }
  | { kind: 'canvas'; path: string }
  | { kind: 'pdf'; path: string }
  /** A Spreadsheet: the sheet and A1 selection on screen, and its cells, since Claude can't read an .xlsx itself (Work Item 87). */
  | { kind: 'spreadsheet'; path: string; sheet?: string; selection?: string; cells?: SheetCells }
  /**
   * A Browser Tab (Work Item 39): its page's URL and title, and the id of its
   * guest's webContents, from which the main process reads the page's text when
   * the message is sent: Claude can't read the page itself.
   */
  | { kind: 'browser'; url: string; title: string; guestId?: number }

/**
 * Cells of a Spreadsheet as CSV, formulas as typed: the selection, or the
 * whole sheet when one cell is selected. `range` is what the CSV covers; `cut`
 * says the cells were cut short (about 200 rows by 50 columns, or 20 kB).
 */
export interface SheetCells {
  range: string
  csv: string
  cut: boolean
}

/** Text selected in a note, as Markdown, with the file lines (from 1) it spans. */
export interface NoteSelection {
  text: string
  startLine: number
  endLine: number
}

/** What happens in a Chat, pushed from the main process as Claude works. */
export type ChatEvent =
  /** A message the user sent; only in a resumed Session's transcript (the Chat shows what it sends itself). */
  | { type: 'prompt'; text: string; images?: ChatImage[] }
  /** More of Claude's Markdown reply; appends to the reply being written. `plan` marks a plan it proposes, which is a reply of its own (Work Item 270). */
  | { type: 'text'; text: string; plan?: boolean }
  | { type: 'toolUse'; id: string; name: string; input: Record<string, unknown> }
  | {
      type: 'toolResult'
      id: string
      output: string
      isError: boolean
      /**
       * For a Write: the file's text before it, null when it made the file. Left
       * out when Claude Code doesn't say (as in a resumed Session's transcript,
       * or a file too large for it to keep), so the card shows only the new text.
       */
      original?: string | null
    }
  | { type: 'turnEnd'; outcome: ChatTurnOutcome; message?: string }
  /** What Claude is doing now, as the stream shows it (Work Item 102). */
  | { type: 'activity'; activity: ChatActivity }
  /** Claude asks to use a tool; answer with `chat.respond`. */
  | {
      type: 'permissionRequest'
      requestId: string
      toolName: string
      input: Record<string, unknown>
      /** Claude Code's own sentence for the ask, e.g. "Claude wants to run npm test". */
      title?: string
      description?: string
      /** False when Claude Code says this ask mustn't offer a lasting rule. */
      canAlwaysAllow: boolean
      /** The only answers this ask takes, on T3 (Work Item 271). Left out on the Agent SDK: yes, no, and always as `canAlwaysAllow` says. */
      decisions?: ApprovalDecision[]
    }
  /** Claude asks the user something and waits for the answers; give them with `chat.answer`. On T3 only (Work Item 271). */
  | { type: 'questionRequest'; requestId: string; questions: ChatQuestion[] }
  /** An ask, or Claude's questions, were answered or withdrawn (the turn stopped): close the dialog. */
  | { type: 'permissionSettled'; requestId: string }
  /** The Session's id, once Claude Code reports it, so the Chat can resume it later; and the backend it is on, as the window is told it. */
  | { type: 'session'; sessionId: string; backend?: ChatBackendId }
  /** The permission mode now in effect, when Claude Code reports it. */
  | { type: 'mode'; mode: ChatMode }
  /** The model the Session started on, when the user hasn't chosen one. */
  | { type: 'model'; model: string }

/** A file as a tab opens it. */
export type TextFile =
  /** `generated`: a file the app writes over again, so it is only to be read. */
  | { status: 'ok'; text: string; generated?: boolean }
  /** Deleted or renamed on disk. */
  | { status: 'missing' }
  /** It can't be read as text: `raw` is as much of it as could be read, for showing, never for saving. */
  | { status: 'unreadable'; error: string; raw: string }

/** A file a tab opens as bytes, such as an .xlsx Spreadsheet: its bytes, or why there are none. */
export type BytesFile =
  | { status: 'ok'; bytes: Uint8Array }
  /** Deleted or renamed on disk. */
  | { status: 'missing' }
  /** It can't be read at all, such as a file this user may not read. */
  | { status: 'unreadable'; error: string }

/** `missing`: an `onlyIfExists` write found the file gone and wrote nothing. */
export type WriteResult = 'written' | 'missing'

/** As `WriteResult`; also `taken`: a `newFile` write found a file already there and wrote nothing. */
export type BytesWriteResult = WriteResult | 'taken'

export interface MoveResult {
  /** Where the file is now, Workspace-relative. */
  path: string
  /**
   * Files whose links the move rewrote, at their paths after the move (the
   * moved file's new path if its own links changed). Open tabs holding them
   * reload, as these writes are the app's own and never arrive as `workspace.changed`.
   */
  rewritten: string[]
}

/** What New Work Item asks for. The app picks the ID, file name, times and `rank`. */
export interface NewWorkItem {
  /** The Repo whose `work-items/` it goes in, by its Workspace-relative folder; `''` or none for the home repo. */
  repo?: string
  type: WorkItemType
  title: string
  /** The Parent's ID: an Epic for a Feature, a Feature for a User Story or Bug, either for an Issue. */
  parent?: number
  /** New by default. */
  state?: State
  /** Backlog by default (Work Item 230). */
  queue?: Queue
  /** The day it must be done by, `YYYY-MM-DD`. */
  due?: string
  /** The day, or local date and time `YYYY-MM-DDTHH:MM`, set aside to work on it. */
  scheduled?: string
  sections?: Partial<WorkItemSections>
}

/** A Work Item as a tab opens it: its text as the editor holds it, or whether there is none. */
export type WorkItemFile =
  | { status: 'ok'; text: string; item: WorkItem }
  | Exclude<TextFile, { status: 'ok' }>

/** `rejected`: the text breaks the Work Item rules, so nothing was written. */
export type WorkItemSaveResult =
  /** `path`: where it is now, renamed to its new slug after a title change. */
  | {
      status: 'saved'
      path: string
      /** What the save dropped and let the rest through without: a dotted key that is no Custom field of the type (ADO #697). */
      warnings?: string[]
    }
  | { status: 'missing' }
  | { status: 'conflict' }
  | { status: 'rejected'; problems: string[] }

/** A file with matches, as Search lists it. */
export interface SearchFile {
  kind: TreeFileKind
  /** Workspace-relative path with `/` separators. */
  path: string
  /** What heads the file's results: a note's title, a Work Item's `#42 Title`, a canvas's name. */
  title: string
  /** For a Work Item: its State as the file gives it, `''` when it has none. */
  state?: State
  /** For a Work Item: whether that State is one of the Workspace's done States, so finished ones can be marked (Work Item 227). */
  done?: boolean
  /** When the file last changed, in milliseconds since 1970. */
  modified: number
  /** Every matching line, in file order (every matching text element, for a canvas). */
  matches: SearchMatch[]
}

export interface SearchResults {
  /** Files with matches, most recently changed first. */
  files: SearchFile[]
  /** True when more files matched than `maxFiles`. */
  moreFiles: boolean
}

export interface SearchOptions {
  /** At most this many files; 200 by default. */
  maxFiles?: number
  /** At most this many matches per file; all by default. */
  maxMatchesPerFile?: number
}

export interface DesktopApi {
  app: {
    recentWorkspaces(): Promise<RecentWorkspace[]>
    /** Shows the system folder picker, then opens the chosen folder. */
    openFolder(): Promise<OpenResult>
    openWorkspace(path: string): Promise<OpenResult>
    /** Signs out of every site in Browser Tabs: empties their one session's cookies, storage and cache (Work Item 35). */
    clearBrowsingData(): Promise<void>
    /** The app's own settings on this machine (the Settings view). */
    settings(): Promise<AppSettings>
    /** Changes some settings, tells every window (`settings.changed`) and answers with all of them. */
    changeSettings(change: Partial<AppSettings>): Promise<AppSettings>
    /**
     * The app's shortcuts (accelerators like `CmdOrCtrl+W`) that a Browser
     * Tab's page passes on to the app instead of keeping (Work Item 32); each
     * arrives as a `browser.shortcut` event. Empty until a window says.
     */
    setBrowserShortcuts(shortcuts: string[]): Promise<void>
    /**
     * Shows a file a Browser Tab downloaded (a `browser.downloaded` event's
     * `path`) in the system's file manager (Work Item 36). Any other path is ignored.
     */
    showDownload(path: string): Promise<void>
  }
  workspace: {
    /** The Workspace open in this window, if any. */
    current(): Promise<WorkspaceInfo | null>
    /** The Explorer tree of this window's Workspace. */
    tree(): Promise<TreeFolder>
    /** The git branch of this window's Workspace, or null without git or a repo. */
    gitBranch(): Promise<string | null>
    /**
     * The Repos of this window's Workspace, by name: the candidates that
     * `.project-manager.json` lists in `repos`. Empty when it lists none.
     */
    repos(): Promise<Repo[]>
    /**
     * Where each Repo's Work Items live, as `.project-manager.json` says (ADO #569):
     * the Workspace's default organization and project, and each Repo's `workItems`
     * block. `resolveRepoWorkItems` applies the one to the other.
     */
    workItemsSettings(): Promise<WorkItemsSettings>
    /**
     * Saves the Workspace's default organization and project; one not given is
     * removed, and a Repo this moves to another organization or project loses its
     * `areaPath`. Rejects, writing nothing, for an organization that isn't Azure DevOps.
     */
    setAdoDefaults(defaults: AdoDefaults): Promise<void>
    /** Saves a checked Repo's `workItems` block, keys the app doesn't know kept. Rejects, writing nothing, if it breaks the rules. */
    setRepoWorkItems(repo: string, config: RepoWorkItemsConfig): Promise<void>
    /**
     * Each Repo's Board settings, its `workItems.board` (docs/specs/board-settings-custom-fields.md,
     * section 1): its chosen Columns and Custom fields. `repoBoard` gives a Repo's, the defaults for one with none.
     */
    boardSettings(): Promise<BoardSettingsByRepo>
    /**
     * Changes a Repo's Board settings (`''` the home repo): each key given is written,
     * `columns: null` meaning every Column again. Other keys are kept. Rejects, writing
     * nothing, when the Repo isn't listed or the file isn't a JSON object.
     */
    setRepoBoard(repo: string, change: BoardSettingsChange): Promise<void>
    /** Every folder one level down with its own `.git`, checked or not, by name, and any listed Repo that has gone. */
    repoCandidates(): Promise<RepoCandidate[]>
    /**
     * Checks or unchecks a Repo in `.project-manager.json`'s `repos`, creating
     * the file when it is missing and keeping its other keys. Rejects, writing
     * nothing, when the file isn't a JSON object or a checked name isn't a candidate.
     * Then, as every Repos write here does, rewrites the home repo's generated
     * blocks (Work Item 138) and resolves with the files it wrote.
     */
    checkRepo(name: string, checked: boolean): Promise<GeneratedBlockWrite[]>
    /** Sets a checked Repo's one-line description in `repos` (`''` clears it), keeping the file's other keys. */
    describeRepo(name: string, about: string): Promise<GeneratedBlockWrite[]>
    /** Shows the OS folder picker for Add a folder… (Work Item 139); null when cancelled. Writes nothing. */
    pickRepoFolder(): Promise<PickedRepoFolder | null>
    /**
     * Adds a picked folder to `folders` as `{ name, path }`, unchecked. Rejects,
     * writing nothing, when it has no `.git`, when the name is taken, or when
     * the file isn't a JSON object.
     */
    addRepoFolder(path: string, name: string): Promise<GeneratedBlockWrite[]>
    /** Takes an added folder out of `folders`, and out of `repos` if checked. The folder on disk is untouched. */
    removeRepoFolder(name: string): Promise<GeneratedBlockWrite[]>
    /** Where New repo… puts a Repo by default, and whether it can use GitHub (Work Item 207). Writes nothing. */
    newRepoDefaults(): Promise<NewRepoDefaults>
    /** Shows the OS folder picker for a new Repo's location; null when cancelled. Writes nothing. */
    pickNewRepoLocation(): Promise<string | null>
    /**
     * Makes a new Repo (Work Item 207): a folder with a README and a first
     * commit, on GitHub too when asked (`origin` set, pushed), then adds it to
     * the choices and checks it. Rejects, creating nothing, when the name is
     * taken on disk, among the Repos or on GitHub.
     */
    createRepo(request: NewRepoRequest): Promise<GeneratedBlockWrite[]>
    /** Each Repo with its Explorer tree, by name; empty when the Workspace has none. */
    repoTrees(): Promise<RepoTree[]>
    /** The text of a file in this window's Workspace, by Workspace-relative path. */
    readFile(path: string): Promise<string>
    /**
     * Writes a file in this window's Workspace, by Workspace-relative path,
     * creating its folder if needed. The name is used exactly as given.
     * `onlyIfExists`: write only over the file as it is, never recreating one
     * deleted or renamed on disk (autosave uses it); resolves `missing` then.
     */
    writeFile(path: string, text: string, options?: { onlyIfExists?: boolean }): Promise<WriteResult>
    /** Reads a file for a tab: its text, or whether it is missing or unreadable. */
    readText(path: string): Promise<TextFile>
    /** Reads a file for a tab as bytes (an .xlsx Spreadsheet): its bytes, or whether it is missing or unreadable. */
    readBytes(path: string): Promise<BytesFile>
    /**
     * Writes a file's bytes (an .xlsx Spreadsheet), by Workspace-relative path,
     * creating its folder if needed. `onlyIfExists`: as `writeFile`, never
     * recreating a file gone from disk. `newFile`: only where nothing is, for
     * Save a copy; resolves `taken`, writing nothing, when a file is there.
     */
    writeBytes(path: string, bytes: Uint8Array, options?: { onlyIfExists: boolean } | { newFile: true }): Promise<BytesWriteResult>
    /** Opens a file of this window's Workspace in VS Code. */
    openInVSCode(path: string): Promise<void>
    /**
     * Opens a file of this window's Workspace in the system's default app for
     * it, as a double-click in Finder would: a Spreadsheet in Excel, Numbers or
     * LibreOffice (Work Item 75). Rejects a path outside the Workspace.
     */
    openPath(path: string): Promise<void>
    /**
     * Renames or moves a file to `to` (Workspace-relative, used exactly as
     * given), taking its `<stem>.assets` folder along and rewriting every path
     * wiki link to it across the Workspace. A folder moves with everything in
     * it, links into it following (Work Item 182). Fails, changing nothing,
     * when `to` is taken, when a folder would go inside itself, or when `from`
     * is the Workspace, a Repo or a `work-items/` folder. None of it is
     * reported as `workspace.changed`.
     */
    move(from: string, to: string): Promise<MoveResult>
    /**
     * Delete, from the Explorer: moves a file, and its `<stem>.assets` folder
     * if it has one, or a folder with everything in it, to the OS trash, and
     * drops it from recent notes and canvases. Links to it are left as they
     * are. Rejects a Work Item, which `workItems.delete` deletes, the
     * Workspace, a Repo, a `work-items/` folder, and a path no longer there.
     * None of it is reported as `workspace.changed`.
     */
    delete(path: string): Promise<void>
    /**
     * New File… and New Folder… (Work Item 183): makes an empty file or folder
     * named `name` in `folder` (`''` for the Workspace root). A file name with
     * no extension gets `.md`. Rejects, making nothing, when the name is taken
     * or can't be used, or the app can't make that kind of file. `kind` is the
     * new file's, null for a folder.
     */
    create(folder: string, name: string, kind: 'file' | 'folder'): Promise<{ path: string; kind: TreeFileKind | null }>
    /**
     * Copy then Paste (Work Item 183): duplicates a file with its
     * `<stem>.assets` folder, or a folder with everything in it, into
     * `folder`, as `<name> copy` when the name is taken. Links are left as
     * they are. Rejects the Workspace, a Repo, a `work-items/` folder and a Work Item.
     */
    copy(from: string, folder: string): Promise<{ path: string }>
    /** Shows a file or folder (`''` for the Workspace) in the system's file manager. */
    reveal(path: string): Promise<void>
    /**
     * Open in VS Code (Work Item 214): opens a file or folder (`''` for the
     * Workspace) in VS Code with its `code` command, else its `vscode://file/`
     * URL. Rejects saying VS Code isn't installed when neither is there.
     */
    launchVSCode(path: string): Promise<void>
    /** Puts the absolute path of a file or folder (`''` for the Workspace) on the clipboard. */
    copyPath(path: string): Promise<void>
    /**
     * The `pm-file:` URL the page loads a Workspace file from, for what it
     * can't read over IPC: a PDF shown by Chromium's viewer in an iframe. Null
     * when the file isn't there. The URL names the Workspace by a token of
     * this window's, never by its folder.
     */
    fileUrl(path: string): Promise<string | null>
  }
  notes: {
    /**
     * Creates an empty note in the Workspace root, named after `title` with the
     * characters Windows and OneDrive refuse taken out (`Untitled note` when nothing
     * is left, or `title` is empty), and never over an existing file.
     */
    create(title: string): Promise<{ path: string }>
    /** Remembers that a note was opened, for the New tab page's recent notes. */
    markOpened(path: string): Promise<void>
    /** Workspace-relative paths of the notes opened most recently, newest first. */
    recent(): Promise<string[]>
  }
  /** Excalidraw canvases: `.excalidraw` files. */
  canvases: {
    /**
     * Creates an empty canvas in the Workspace root, named after `title` as a
     * note would be (`Untitled canvas` when nothing is left), and never over an existing file.
     */
    create(title: string): Promise<{ path: string }>
    /** Remembers that a canvas was opened, for the New tab page's recent canvases. */
    markOpened(path: string): Promise<void>
    /** Workspace-relative paths of the canvases opened most recently, newest first. */
    recent(): Promise<string[]>
    /** The window's answer to a `canvas.draw` request: the converted scene's text, or why it couldn't convert it. */
    drawn(requestId: string, result: DrawResult): Promise<void>
  }
  /** Spreadsheets: `.xlsx` and `.csv` files, opened in a Spreadsheet Tab. */
  spreadsheets: {
    /**
     * Creates a blank `.xlsx` with one empty sheet in the Workspace root, as
     * `Untitled spreadsheet.xlsx` (numbered past any already there), never over an existing file.
     */
    create(): Promise<{ path: string }>
  }
  /**
   * Work Items, in the app's database (ADR 0011): each Repo's are Local or in
   * Azure DevOps. A Work Item's identity to the window is its virtual
   * Workspace-relative path (`<repo>/work-items/<id>-<slug>.md`, no file);
   * IDs and Parents are per Repo.
   */
  workItems: {
    importOffers(): Promise<{ repo: string; count: number }[]>
    decideImport(repo: string, accept: boolean): Promise<void>
    sync: {
      status(): Promise<SyncStatus[]>
      syncNow(): Promise<void>
      /** Pushes what is queued for a Work Item now, without waiting out its delay or backoff (ADO #582); never a held conflict. */
      flush(uid: string): Promise<void>
      retry(uid: string): Promise<void>
      revert(uid: string): Promise<void>
    }
    /** Every Work Item of the home repo and every Repo, in ID order, each with its `repo`. */
    list(): Promise<ValidWorkItem[]>
    /**
     * The Workspace's States, in order (Work Item 226): `.project-manager.json`'s
     * `states`, or Open, In-Progress and Closed (done) when it sets none. A list
     * that breaks the rules is set aside for the default, and `problem` says why.
     */
    states(): Promise<WorkspaceStates>
    /** Where each Repo's States come from (ADR 0009): what the Board's Columns and the State pickers read. */
    stateSources(): Promise<StateSources>
    /**
     * Saves the Workspace's States from Settings (Work Item 228): reordered, a
     * done flag changed or a State added. Rejects a list that breaks the rules
     * (a name empty or taken, ignoring case; no State; none done) or that
     * leaves out a State Work Items hold, writing nothing.
     */
    setStates(states: WorkspaceState[]): Promise<void>
    /**
     * Renames a State and moves every Work Item that holds it, in the home repo
     * and each Repo, to the new name, without stamping `updated`. Returns their paths.
     */
    renameState(from: State, to: string): Promise<{ written: string[] }>
    /**
     * Deletes a State. Work Items that hold it move to `moveTo`, stamping
     * `updated`; without one, a held State is refused. The last State and the
     * last done one can't be deleted. Returns the paths of those moved.
     */
    deleteState(name: State, moveTo?: State): Promise<{ written: string[] }>
    /** Creates a Work Item in `input.repo` with that Repo's next free ID. Rejects, writing nothing, if it breaks the rules (a wrong Parent, say). */
    create(input: NewWorkItem): Promise<{ id: number; path: string }>
    /** Reads a Work Item for its tab. */
    open(path: string): Promise<WorkItemFile>
    /**
     * Saves a Work Item's text from its tab, stamping `created` and `updated`.
     * A changed title changes its path to `<id>-<new slug>.md`; links to a slug
     * it has had still resolve. Text that breaks the rules is refused. With
     * `base`, the text the tab opened, the save is merged field by field with
     * what has changed since. `missing` once it's deleted.
     */
    save(path: string, text: string, options?: { onlyIfExists?: boolean; base?: string }): Promise<WorkItemSaveResult>
    /**
     * Moves a Work Item on the Board: within its Column (rank only, `updated`
     * untouched) or to another (State and rank, stamping `updated`); renumbers
     * the Column when there's no room. Returns the paths changed, which open
     * tabs should merge. Rejects for no such Work Item or a State the Workspace
     * hasn't, writing nothing.
     */
    move(move: BoardMove): Promise<{ written: string[] }>
    /**
     * Re-ranks a Work Item among its Queue's (the Backlog table, Work Item
     * 235): rank only, `updated` untouched, renumbering its Repo's part of the
     * Queue when there's no room. Returns the paths changed.
     */
    rank(move: QueueRankMove): Promise<{ written: string[] }>
    /** Moves a Work Item to another of the Workspace's States, stamping `updated`. */
    setState(path: string, state: State): Promise<WorkItemSaveResult>
    /**
     * Moves Work Items to another Queue (the bulk moves, Work Item 234),
     * stamping `updated` on each. Only those named change: a Parent's children
     * stay where they are. Skips one already there or missing. Returns the
     * paths changed, which open tabs should merge.
     * With `state` (the Backlog's "→ Active…", Work Item 235) each also moves
     * to that State; one the Workspace hasn't is refused, writing nothing.
     */
    setQueue(paths: string[], queue: Queue, state?: State): Promise<{ written: string[] }>
    /** Sets or clears (`null`) a Work Item's `due` and `scheduled` dates, stamping `updated`; a bad date is rejected. */
    setDate(path: string, date: WorkItemDate): Promise<WorkItemSaveResult>
    /** Adds whole minutes to a Work Item's Time spent, as the store holds it now, stamping `updated` (Work Item 205). */
    addTimeSpent(path: string, minutes: number): Promise<WorkItemSaveResult>
    /**
     * Delete: clears `parent` on the Work Item's children, then deletes the
     * Work Item (marked deleted in Local SQLite with no UI/Trash restore, or
     * queued for deletion in Azure DevOps). Resolves with the children it changed.
     */
    delete(path: string): Promise<{ orphaned: string[] }>
  }
  /** Wiki links: `[[path]]`, `[[path|alias]]`, `[[path#heading]]`, with Workspace-relative paths. */
  links: {
    /** Every note, canvas, Work Item and image a link can point at, for autocomplete; nearest the root first. */
    targets(): Promise<LinkTarget[]>
    /**
     * The file a link opens: a Work Item by its path (its current slug or one it
     * has had); else by exact path, then with `.md` added, then the first link
     * target with that name or stem. Takes a bare target or a whole `[[…]]`; `#heading` and alias
     * are ignored. A bare ID, `[[12]]`, is the Work Item with that ID in the
     * Repo of `from`, the linking file (the home repo's without one). Null
     * when nothing matches.
     */
    resolve(target: string, from?: string): Promise<LinkTarget | null>
    /** The folders, absolute, that a path in a Chat may be under: the Workspace and the folders reached from it. */
    folders(): Promise<string[]>
    /**
     * A file path Claude mentioned in a Chat: absolute (inside the Workspace)
     * or relative, perhaps with `:line` after it. A relative path is read from
     * `folder`, the Chat's Workspace-relative cwd, first, then from the
     * Workspace root. Unlike `resolve`, no guessing by name. Null unless it's
     * a file in the Workspace.
     */
    file(path: string, folder?: string, backend?: ChatBackendId): Promise<LinkTarget | null>
  }
  /** Search across notes, every Work Item and canvas text (#23). */
  search: {
    /**
     * Literal, case-insensitive matches of `query` (at least 3 characters, or
     * nothing is found), with inline Markdown ignored. Files over 2 MB are
     * skipped. Scans the Workspace on each call; there is no index.
     */
    run(query: string, options?: SearchOptions): Promise<SearchResults>
    /**
     * Every tag in the Workspace's notes and Work Items, `#tag` in the text and
     * `tags:` in the frontmatter, with how many have each; sorted by name
     * (Work Item 212). `tag:name` in a query to `run` keeps to those with it.
     */
    tags(): Promise<TagCount[]>
  }
  /** Images pasted or dropped into a note, kept beside it in `<stem>.assets/`. */
  images: {
    /**
     * Saves an image for a note as `<note-dir>/<stem>.assets/<first 12 hex of sha256>.<ext>`
     * (the same image is stored once). `link` is the note-relative, percent-encoded
     * path to write in the note's Markdown.
     */
    save(notePath: string, bytes: Uint8Array, mimeType: string): Promise<{ path: string; link: string }>
    /** An image a note links to (relative to the note), as a data URL to show. */
    load(notePath: string, link: string): Promise<string>
  }
  layout: {
    /** This window's Workspace's saved layout, or null if it has none yet. */
    load(): Promise<WorkspaceLayout | null>
    save(layout: WorkspaceLayout): Promise<void>
    /** The Repo picked last on a Board in this Workspace (#202), `''` the home repo, or null for All Repos. Per machine, never in the Workspace. */
    boardRepo(): Promise<string | null>
    /** Remembers the Repo just picked on a Board, null for All Repos; a Board tab opened with no saved view starts on it. */
    setBoardRepo(repo: string | null): Promise<void>
  }
  /** Terminals: the user's login shell in a pty (Work Item 242). Output arrives as `terminal.data` events. */
  terminal: {
    /**
     * Starts the shell for the Terminal `id` (chosen by the renderer, so it can listen before output arrives),
     * in `cwd`: a Workspace-relative folder such as a Repo, or `''` (the default) for the Workspace root (Work Item 61).
     */
    spawn(id: string, size: { cols: number; rows: number }, cwd?: string): Promise<void>
    /** Sends keystrokes or pasted text to the Terminal. */
    write(id: string, data: string): Promise<void>
    resize(id: string, size: { cols: number; rows: number }): Promise<void>
    /** Ends the Terminal's process. Killing one that has already ended does nothing. */
    kill(id: string): Promise<void>
  }
  /** Chats: Claude Code through the Agent SDK, in this window's Workspace root. Claude's work arrives as `chat.event` events. */
  /**
   * Calendar accounts' feed (Work Item 49): external calendars shown read-only
   * in the Calendar. The accounts themselves are Connections (Work Item 165):
   * added, changed, checked and removed through `connections`. Per machine,
   * not per Workspace, so these work in any window.
   */
  calendar: {
    /** The accounts, with the colour each is shown in. */
    accounts(): Promise<CalendarAccount[]>
    /** How each account's last fetch went. */
    statuses(): Promise<AccountStatus[]>
    /**
     * The events in a span (UTC instants, `end` exclusive) and each account's
     * status, from the cache when it covers the span, fetching otherwise.
     */
    events(range: { start: string; end: string }): Promise<CalendarFeed>
    /** Fetches every account again now; resolves when all have ended. */
    refresh(): Promise<void>
    /** Whether this window shows a Calendar Tab: accounts are refetched every few minutes while any window does. */
    watch(on: boolean): Promise<void>
  }
  /**
   * Connections (Work Item 165): the accounts, keys and sign-ins the app's
   * features use, in one model and one store. Per machine, not per Workspace.
   * Changes arrive on `connections.changed` in every window.
   */
  connections: {
    list(): Promise<Connection[]>
    /** Adds a Connection; a bad input is rejected with what is wrong. The secret is stored encrypted and never returned. */
    add(input: ConnectionInput): Promise<ConnectionSave>
    /** Changes a Connection (`id` set). A missing `secret` keeps the stored one; null clears it. */
    change(input: ConnectionInput): Promise<ConnectionSave>
    /** Checks a Connection now (fetches a calendar's events, tries a key) and answers with how it went. */
    test(id: string): Promise<ConnectionStatus>
    remove(id: string): Promise<void>
    /** Runs one of the Connection's own actions, such as a Google account's Sign in; resolves when it has ended, or with why it didn't. */
    act(id: string, action: string): Promise<ConnectionActionResult>
    /** Where secrets are kept on this machine, so Settings can warn when it is nowhere safe. */
    secrets(): Promise<SecretsInfo>
  }
  chat: {
    /** The installed `claude` and its version. */
    cli(): Promise<ClaudeCli>
    /** Closes the outdated-`claude` warning for the version installed now, on this machine, until a different `claude` is installed (Work Item 110). */
    dismissCliWarning(): Promise<void>
    /**
     * Sends a message in a Chat (id chosen by the renderer), starting its Session on the first one. Resolves once sent.
     * `chips` tell Claude what's on screen; it reads the files itself. `images` go to Claude with the text.
     */
    send(chatId: string, text: string, chips?: ContextChip[], images?: ChatImage[]): Promise<void>
    /**
     * Stops the turn in progress, as Stop and Escape do. The turn always ends with an `interrupted` turnEnd:
     * at once when the Session is already gone, or after a timeout when Claude Code doesn't answer (Work Item 103).
     */
    interrupt(chatId: string): Promise<void>
    /** Ends a Chat's Session, when its tab closes. */
    close(chatId: string): Promise<void>
    /** Answers a `permissionRequest`. */
    respond(chatId: string, requestId: string, decision: ApprovalDecision): Promise<void>
    /** Answers a `questionRequest`. */
    answer(chatId: string, requestId: string, answers: ChatAnswers): Promise<void>
    /**
     * Sets the folder the Chat's Sessions run in: a Workspace-relative folder such as a Repo,
     * or `''` (the default) for the Workspace root (Work Item 61). Refused for a folder outside
     * the Workspace, or while a Session is already running in another folder.
     */
    setCwd(chatId: string, cwd: string): Promise<void>
    /**
     * Puts a Chat that will carry on a Session on the Session's backend, whichever Settings has now (Work Item 269).
     * Called before anything else is asked of the Chat, which by then has its backend for good.
     */
    setBackend(chatId: string, backend: ChatBackendId): Promise<void>
    /** What the Chat is on, which it then keeps: for one asked nothing yet, the backend chosen in Settings. Picks the Chat's view (Work Item 270). */
    backend(chatId: string): Promise<ChatBackendId>
    /** Switches the Chat's permission mode, now or for when its Session starts; resolves to the mode in effect. */
    setMode(chatId: string, mode: ChatMode): Promise<ChatMode>
    /** Switches the Chat's model, now or for when its Session starts. */
    setModel(chatId: string, model: string): Promise<void>
    /** Sets the Chat's effort from its next message on, now or for when its Session starts; null goes back to Claude Code's default (Work Item 100). */
    setEffort(chatId: string, effort: ChatEffort | null): Promise<void>
    /** The models the Chat's Session can switch to (starting the Session if needed). */
    models(chatId: string): Promise<ChatModel[]>
    /**
     * The models Claude Code offers, for the Chat defaults in Settings (Work Item 239): asked of a
     * short-lived Claude Code in the home folder, so it needs no Chat or Workspace. Empty without `claude`.
     */
    defaultModels(): Promise<ChatModel[]>
    /** The `/commands` the Chat's Session understands (starting the Session if needed). */
    commands(chatId: string): Promise<ChatCommand[]>
    /** The chosen Chat backend's past Sessions started in the Chat's cwd (the Workspace root or its Repo), newest first. Terminal Sessions aren't listed. */
    sessions(chatId: string): Promise<PastSession[]>
    /** Makes the Chat carry on a past Session from its next message. `backend` is the Session's; the one chosen in Settings when left out. */
    resume(chatId: string, sessionId: string, backend?: ChatBackendId): Promise<ResumeResult>
    /** Whether the Chat's running Session started before the checked Repos last changed, so it still reaches what it started with (Work Item 137). */
    needsRestart(chatId: string): Promise<boolean>
    /** Ends the Chat's Session; its next message carries the Session on, with the reach the checked Repos give now. */
    restart(chatId: string): Promise<void>
  }
  /** The user's installed T3 Code, which the Chats on the T3 backend run on (ADR 0015). Per machine. Only those Chats ask for it. */
  t3: {
    /**
     * Connects to T3, starting its server if need be, or looks for it again when the last try found nothing usable
     * (the setup panel's Check again, Work Item 266). Resolves with where that ended; every change on the way is a `t3.status` event.
     */
    connect(): Promise<T3Status>
  }
  /**
   * Whether the Provider that Chats on T3 talk to is ready, and its fixes (Work Item 274). Per machine, not per
   * Chat: every window shows the same. A fix resolves without saying how it went; each change arrives on `chatProvider.changed`.
   */
  chatProvider: {
    /** Null when there's no T3 to ask. */
    state(): Promise<ProviderState | null>
    /** Looks again, as when the user may have fixed it outside the app. */
    check(): Promise<void>
    /** Starts a sign-in, by one of `methods` or the default one. */
    signIn(methodId?: string): Promise<void>
    cancelSignIn(): Promise<void>
    /** Opens the page of a browser or device-code sign-in in the user's browser. */
    openSignInPage(): Promise<void>
    /** Hands over the code or address the browser ended on (`pasteBack`). */
    finishSignIn(pasted: string): Promise<void>
    respond(response: ProviderSignInResponse): Promise<void>
    install(): Promise<void>
    update(): Promise<void>
    /** Closes the notice of a newer version, on this machine, until the Provider has another version. */
    dismissOlder(): Promise<void>
  }
  /**
   * Read aloud (Work Item 152): its engine's settings and speech for some
   * text. Per machine, not per Workspace, so these work in any window.
   */
  readAloud: {
    settings(): Promise<ReadAloudSettings>
    /**
     * Chooses Azure Speech's voice, one of the voices Azure offers in the connected region. Connecting, replacing
     * the key and disconnecting are the `connections` group's, as the `azure-speech` kind (Work Item 167).
     */
    saveAzureVoice(voice: string): Promise<AzureSpeechSave>
    /** The English voices Azure offers in the connected region. */
    voices(): Promise<VoicesResult>
    /**
     * Speech for `text` (a sentence or a short passage) in the chosen voice of the engine in use: an audio
     * file's bytes, or why there is none. When Azure Speech fails and the local model is downloaded, the
     * audio is the local voice's and carries a `notice` saying so (Work Item 147).
     */
    speak(text: string): Promise<SpeechResult>
    /**
     * Downloads the local voice's model into the app's data folder (Work Item 147). Resolves when it has
     * ended: the model is `ready`, `failed` with why, or `absent` when cancelled. Progress arrives on `readAloud.changed`.
     */
    downloadModel(): Promise<ReadAloudSettings>
    /** Stops the download under way, leaving nothing behind. */
    cancelDownload(): Promise<ReadAloudSettings>
    /** Removes the local model's files, turning the local voice off. */
    removeModel(): Promise<ReadAloudSettings>
    /** Chooses the local voice, one of `LOCAL_VOICES` by name. */
    saveLocalVoice(voice: string): Promise<ReadAloudSettings>
    /** Switches reads to Azure Speech or the local voice; it is used while it can speak. */
    useEngine(engine: ReadAloudEngine): Promise<ReadAloudSettings>
  }
  /**
   * Azure DevOps through the installed `az` CLI (ADR 0011, ADO #568), for Board
   * Settings. The login is this machine's, not a Workspace's, so these work in
   * any window. A failure is answered as a value saying which kind it is.
   */
  ado: {
    /** Whether `az`, its `azure-devops` extension and a signed-in account are there. */
    health(): Promise<AzHealth>
    /**
     * Starts `az login` with a device code and answers the page and code to show. One sign-in
     * runs at a time, for the whole app: asking again answers the same code.
     */
    signIn(): Promise<AdoResult<AzDeviceCode>>
    /** Resolves when the latest sign-in has ended, saying how. */
    waitForSignIn(): Promise<AzSignInOutcome>
    cancelSignIn(): Promise<void>
    /**
     * The page and code of the sign-in under way, started from this window or another, so a view
     * opened again can show them; null when none is running.
     */
    pendingSignIn(): Promise<AzDeviceCode | null>
    /** An organization's projects, by name. */
    projects(org: string): Promise<AdoResult<AdoProject[]>>
    /** A project's area paths, as `System.AreaPath` holds them. */
    areaPaths(scope: AdoScope): Promise<AdoResult<string[]>>
  }
}

/** The app's own per-machine settings, shown in the Settings view. */
export interface AppSettings {
  /** A web link clicked in a Note opens a Browser Tab rather than the system browser (Work Item 38). */
  openWebLinksInApp: boolean
  /**
   * Keyboard shortcuts the user changed (Work Item 163): command id to its
   * accelerator (`CmdOrCtrl+Shift+K`), or null for one unbound. A command not
   * listed keeps its default. The renderer's command registry cleans the map
   * (`cleanCommandBindings`) before applying it; main keeps what it is sent,
   * shape-checked only.
   */
  commandBindings: Record<string, string | null>
  /** How fast Read aloud reads, 0.75 to 3 times normal, set in its player (Work Item 150). */
  readAloudSpeed: number
  /** The title bar's clock (Work Item 191): where it shows, seconds, and 12- or 24-hour time. */
  clock: ClockSettings
  /** What a new Chat starts with (Work Item 239). */
  chatDefaults: ChatDefaults
  /** What runs a new Chat (Work Item 263); a Chat already open keeps the backend it started on until it's closed. */
  chatBackend: ChatBackendId
}

export const DEFAULT_APP_SETTINGS: AppSettings = { openWebLinksInApp: false, commandBindings: {}, readAloudSpeed: 1, clock: DEFAULT_CLOCK_SETTINGS, chatDefaults: DEFAULT_CHAT_DEFAULTS, chatBackend: DEFAULT_CHAT_BACKEND }

/** Events the main process pushes to a window, by name, with their payloads. */
export interface ApiEvents {
  /** Sync status or the SQLite Work Item cache changed in this Workspace. */
  'workItems.sync.changed': {
    rekeyed?: { from: string; to: string; repo?: string; path?: string }
    /** Affected Work Item uids when known; absent means any Work Item may have changed. */
    uids?: string[]
    /** Affected Repo-scoped Work Item paths when known. */
    paths?: string[]
  }
  /** Output from a Terminal's process. */
  'terminal.data': { id: string; data: string }
  /** A Terminal's process ended by itself (not by `terminal.kill`). */
  'terminal.exit': { id: string; exitCode: number }
  /** Something happened in a Chat. */
  'chat.event': { chatId: string; event: ChatEvent }
  /** What `chatProvider.state` answers has changed (Work Item 274). */
  'chatProvider.changed': ProviderState | null
  /** Where the app stands with T3 changed (Work Item 266). Never sent while nothing has asked for T3. */
  't3.status': T3Status
  /**
   * Files or folders in the Workspace were added, changed, removed or renamed
   * by something other than this app (Claude, an editor, git, a sync tool).
   * Workspace-relative paths with `/`; a folder's path stands for everything
   * in it. The app's own writes are never reported.
   */
  'workspace.changed': { paths: string[] }
  /** Claude asked to show the user something (`open_in_app`, #47): open it by the tab-opening rule. */
  'shell.open': { item: OpenInAppItem; toSide: boolean }
  /**
   * Claude's `draw_canvas` (Work Items 112, 113): draw the call on the Canvas
   * at `path` with Excalidraw and answer with `canvases.drawn` and the same
   * `requestId`. A Tab of the window with the Canvas open takes the change
   * itself; otherwise it is drawn on `text`, the file as main read it
   * (absent for a new Canvas).
   */
  'canvas.draw': { requestId: string; path: string; call: DrawCall; text?: string }
  /** Calendar accounts changed, or a fetch of their events ended: ask `calendar.events` or `calendar.statuses` again. */
  'calendar.changed': Record<string, never>
  /** A Connection was added, changed, checked or removed (Work Item 165): ask `connections.list` again. */
  'connections.changed': Record<string, never>
  /**
   * A page in a Browser Tab opened a link in a new tab, or called `window.open`
   * without a size (Work Item 36): the Browser Tab whose guest has `guestId`
   * opens `url` as a new Browser Tab in its own Tab group, in the background or not.
   */
  'browser.popup': { guestId: number; url: string; background: boolean }
  /** A download from a Browser Tab ended: saved to `path` in the Downloads folder (`ok`), or failed. */
  'browser.downloaded': { fileName: string; path: string; ok: boolean }
  /** The app's settings changed, in this window's Settings view or another's. */
  'settings.changed': AppSettings
  /** Read aloud's settings changed, in this window's Settings view or another's (Work Item 152). */
  'readAloud.changed': ReadAloudSettings
  /** One of the app's shortcuts, pressed while a Browser Tab's page had the keyboard (Work Item 32): the page never saw it. */
  'browser.shortcut': BrowserShortcut
}

/** A key pressed in a Browser Tab's page, as a `keydown` in the window would describe it. */
export interface BrowserShortcut {
  key: string
  code: string
  ctrlKey: boolean
  metaKey: boolean
  altKey: boolean
  shiftKey: boolean
}

/** What `open_in_app` opens: a note, Work Item, canvas, PDF or Spreadsheet by its Workspace-relative path, the Board, or a web page in a Browser Tab. */
export type OpenInAppItem =
  | { kind: 'note' | 'workItem' | 'canvas' | 'pdf' | 'spreadsheet'; path: string }
  | { kind: 'board' }
  | { kind: 'browser'; url: string }

/**
 * A window's answer to `canvas.draw`: the scene after the call as the Canvas
 * tab saves it (`serializeAsJSON`), or an error. `inTab` when a Tab took the
 * change, so its autosave writes it and main doesn't.
 */
export type DrawResult = { text: string; inTab?: boolean } | { error: string }

export type ApiEvent = keyof ApiEvents

export const API_EVENTS: readonly ApiEvent[] = [
  'workItems.sync.changed',
  'terminal.data',
  'terminal.exit',
  'chat.event',
  'chatProvider.changed',
  't3.status',
  'workspace.changed',
  'shell.open',
  'canvas.draw',
  'calendar.changed',
  'connections.changed',
  'browser.popup',
  'browser.downloaded',
  'browser.shortcut',
  'settings.changed',
  'readAloud.changed',
]

/** What the preload exposes as `window.desktop`: the API, plus push events from the main process. */
export type DesktopBridge = DesktopApi & {
  /** Listens for an event pushed to this window; returns a function that stops listening. */
  on<E extends ApiEvent>(event: E, listener: (payload: ApiEvents[E]) => void): () => void
}

/** Channel names derived from the API, e.g. `workspace.tree`. */
type Channels<T> = {
  [K in keyof T & string]: T[K] extends (...args: never[]) => unknown ? K : `${K}.${Channels<T[K]>}`
}[keyof T & string]
export type ApiChannel = Channels<DesktopApi>

export const API_CHANNELS: readonly ApiChannel[] = [
  'app.recentWorkspaces',
  'app.openFolder',
  'app.openWorkspace',
  'app.clearBrowsingData',
  'app.settings',
  'app.changeSettings',
  'app.setBrowserShortcuts',
  'app.showDownload',
  'workspace.current',
  'workspace.tree',
  'workspace.gitBranch',
  'workspace.repos',
  'workspace.workItemsSettings',
  'workspace.setAdoDefaults',
  'workspace.setRepoWorkItems',
  'workspace.boardSettings',
  'workspace.setRepoBoard',
  'workspace.repoCandidates',
  'workspace.checkRepo',
  'workspace.describeRepo',
  'workspace.pickRepoFolder',
  'workspace.addRepoFolder',
  'workspace.removeRepoFolder',
  'workspace.newRepoDefaults',
  'workspace.pickNewRepoLocation',
  'workspace.createRepo',
  'workspace.repoTrees',
  'workspace.readFile',
  'workspace.writeFile',
  'workspace.readText',
  'workspace.readBytes',
  'workspace.writeBytes',
  'workspace.openInVSCode',
  'workspace.openPath',
  'workspace.move',
  'workspace.delete',
  'workspace.create',
  'workspace.copy',
  'workspace.reveal',
  'workspace.launchVSCode',
  'workspace.copyPath',
  'workspace.fileUrl',
  'notes.create',
  'notes.markOpened',
  'notes.recent',
  'canvases.create',
  'canvases.markOpened',
  'canvases.recent',
  'canvases.drawn',
  'spreadsheets.create',
  'workItems.sync.status',
  'workItems.sync.syncNow',
  'workItems.sync.flush',
  'workItems.sync.retry',
  'workItems.sync.revert',
  'workItems.importOffers',
  'workItems.decideImport',
  'workItems.list',
  'workItems.states',
  'workItems.stateSources',
  'workItems.setStates',
  'workItems.renameState',
  'workItems.deleteState',
  'workItems.create',
  'workItems.open',
  'workItems.save',
  'workItems.move',
  'workItems.rank',
  'workItems.setState',
  'workItems.setQueue',
  'workItems.setDate',
  'workItems.addTimeSpent',
  'workItems.delete',
  'links.targets',
  'links.resolve',
  'links.file',
  'links.folders',
  'search.run',
  'search.tags',
  'images.save',
  'images.load',
  'layout.load',
  'layout.save',
  'layout.boardRepo',
  'layout.setBoardRepo',
  'terminal.spawn',
  'terminal.write',
  'terminal.resize',
  'terminal.kill',
  'calendar.accounts',
  'calendar.statuses',
  'calendar.events',
  'calendar.refresh',
  'calendar.watch',
  'connections.list',
  'connections.add',
  'connections.change',
  'connections.test',
  'connections.remove',
  'connections.act',
  'connections.secrets',
  'chat.cli',
  'chat.dismissCliWarning',
  'chat.send',
  'chat.interrupt',
  'chat.close',
  'chat.respond',
  'chat.answer',
  'chat.setCwd',
  'chat.setBackend',
  'chat.backend',
  'chat.setMode',
  'chat.setModel',
  'chat.setEffort',
  'chat.models',
  'chat.defaultModels',
  'chat.commands',
  'chat.sessions',
  'chat.resume',
  'chat.needsRestart',
  'chat.restart',
  'chatProvider.state',
  'chatProvider.check',
  'chatProvider.signIn',
  'chatProvider.cancelSignIn',
  'chatProvider.openSignInPage',
  'chatProvider.finishSignIn',
  'chatProvider.respond',
  'chatProvider.install',
  'chatProvider.update',
  'chatProvider.dismissOlder',
  't3.connect',
  'readAloud.settings',
  'readAloud.saveAzureVoice',
  'readAloud.voices',
  'readAloud.speak',
  'readAloud.downloadModel',
  'readAloud.cancelDownload',
  'readAloud.removeModel',
  'readAloud.saveLocalVoice',
  'readAloud.useEngine',
  'ado.health',
  'ado.signIn',
  'ado.waitForSignIn',
  'ado.cancelSignIn',
  'ado.pendingSignIn',
  'ado.projects',
  'ado.areaPaths',
]
