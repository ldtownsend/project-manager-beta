import { useCallback, useRef, useState } from 'react'
import type { RepoTree, RepoWorktree, TreeFile, TreeFileKind, TreeFolder, TreeNode } from '../../shared/api'
import { holdsWorkItems, homeFilesTree, isWithin, withoutWorkItemsFolder } from '../../shared/tree'
import { editableName, movedPath, pathAfterMove, renamedFolderPath, renamedPath } from './explorerPaths'
import { FilesMenu, type FilesMenuAction } from './FilesMenu'
import { displayName, FOLDER_DRAG_TYPE, ITEM_DRAG_TYPE, readDraggedItem, type OpenableItem } from './shell/items'
import type { OpenOptions } from './shell/tabs'
import { opensToSide } from './platform'
import { SidebarSection } from './SidebarSection'

/** Opens an item as a tab; `toSide` for ⌘-click (Ctrl-click on Windows), `preview` for a single click. */
export type OpenItem = (item: OpenableItem, options: OpenOptions) => void

/** Renames or moves a file or folder to a new Workspace-relative path; rejects with the reason when it can't. */
export type MoveItem = (from: string, to: string) => Promise<void>

/** Moves a file, or a folder with everything in it, to the OS trash; rejects with the reason when it can't. */
export type DeleteItem = (path: string) => Promise<void>

/** Makes a file or folder in a folder; resolves with its path, and a file's kind. Rejects with the reason when it can't. */
export type CreateItem = (folder: string, name: string, kind: 'file' | 'folder') => Promise<{ path: string; kind: TreeFileKind | null }>

/** Duplicates a file or folder into a folder; rejects with the reason when it can't. */
export type CopyItem = (from: string, folder: string) => Promise<void>

/** What Cut or Copy last took, waiting for Paste: inside the app, never on the OS clipboard (Work Item 183). */
export interface HeldItem {
  path: string
  kind: TreeNode['kind']
  cut: boolean
}

const MARKERS = { note: '¶', canvas: '◇', workItem: '#', pdf: '▤', spreadsheet: '▦' } as const

function label(node: TreeNode): string {
  return node.kind === 'folder' ? node.name : displayName(node.name)
}

/** Notes, canvases, PDFs and Spreadsheets are renamed and moved here; a Work Item's name follows its title (#36). */
const canMove = (node: TreeNode): node is TreeFile => node.kind === 'note' || node.kind === 'canvas' || node.kind === 'pdf' || node.kind === 'spreadsheet'

/** The part of a node's name a rename changes: all of a folder's. */
const nameEdited = (node: TreeNode) => (node.kind === 'folder' ? node.name : editableName(node.name))

const parentOf = (path: string) => path.slice(0, Math.max(0, path.lastIndexOf('/')))

const messageOf = (error: unknown) => {
  const message = error instanceof Error ? error.message : String(error)
  // Errors crossing the preload come prefixed by Electron's IPC wrapper.
  return message.replace(/^Error invoking remote method '[^']+': (Error: )?/, '')
}

interface TreeActions {
  onOpen: OpenItem
  /** Whether a folder shows what is in it. */
  isOpen(folder: string): boolean
  toggle(folder: string): void
  /** The file or folder whose name is being edited, if any. */
  renaming: string | null
  startRename(path: string): void
  /** The kind of thing being named inside `folder` by New File… or New Folder…, if any. */
  creatingIn(folder: string): 'file' | 'folder' | null
  finishCreate(name: string | null): void
  /** Whether a file or folder has been cut and not yet pasted. */
  isCut(path: string): boolean
  finishRename(node: TreeNode, name: string | null): void
  startDelete(node: TreeNode): void
  /** The folder being dragged, or null once its drag ends: a drag's data can't be read while it is over a target. */
  dragFolder(path: string | null): void
  /** Whether what is dragged may be dropped into `folder` (`''` for the Workspace root). */
  acceptsFolder(folder: string): boolean
  /** Moves a dragged file or folder into `folder` (`''` for the Workspace root). */
  dropInto(folder: string, data: DataTransfer): void
  showMenu(node: TreeNode, x: number, y: number): void
  /** A short note shown beside a folder, such as a Repo's branch. */
  detailOf(folder: TreeFolder): string | undefined
  /** The worktrees listed first inside a folder: a Repo's own (Work Item 59). */
  worktreesOf(folder: TreeFolder): readonly RepoWorktree[]
}

const NO_WORKTREES: readonly RepoWorktree[] = []

const acceptsDrop = (actions: TreeActions, folder: string, event: React.DragEvent) =>
  actions.acceptsFolder(folder) && [ITEM_DRAG_TYPE, FOLDER_DRAG_TYPE].some((type) => event.dataTransfer.types.includes(type))

/** Delete, or ⌘⌫ as in the Finder, on a focused row. */
const isDeleteKey = (event: React.KeyboardEvent) => event.key === 'Delete' || (event.key === 'Backspace' && event.metaKey)

/** The home repo as the first root of the Files tree: the Workspace's own files under its name, with its branch. */
export interface HomeRoot {
  name: string
  branch: string | null
  tree: TreeFolder
}

/**
 * The Explorer's Files section (Work Item 181): one tree whose roots are the
 * home repo, named after the Workspace and open, and then each Repo, collapsed,
 * as a VS Code multi-root workspace shows its folders. Every root shows its
 * files in the folders they sit in, under its own ignore rules, without its
 * `work-items/` folder. A Repo's worktrees are listed first inside it (Work
 * Item 59). Files open, rename, move and delete by Workspace-relative path,
 * so a file or folder dragged onto a folder moves there whichever root it came
 * from (Work Item 182). The roots themselves stay put.
 */
export function FilesSection({
  home,
  repos,
  collapsed,
  onToggle,
  ...handlers
}: {
  home: HomeRoot
  repos: RepoTree[]
  collapsed: boolean
  onToggle: () => void
  onOpen: OpenItem
  onMove: MoveItem
  onDelete: DeleteItem
  onCreate: CreateItem
  onCopy: CopyItem
  held: HeldItem | null
  onHold: (item: HeldItem | null) => void
}) {
  const repoPaths = repos.map((repo) => repo.path)
  const roots: TreeFolder[] = [
    { kind: 'folder', name: home.name, path: '', children: homeFilesTree(home.tree, repoPaths).children },
    ...repos.map((repo) => withoutWorkItemsFolder(repo.tree)),
  ]
  const branches = new Map<string, string | null>([['', home.branch], ...repos.map((repo) => [repo.path, repo.branch] as const)])
  const worktrees = new Map(repos.map((repo) => [repo.path, repo.worktrees]))
  return (
    <SidebarSection title="Files" fill collapsed={collapsed} onToggle={onToggle}>
      <FileTree
        title="Files"
        roots={roots}
        // A note moved into a work-items/ folder would become a Work Item, so nothing is dropped there.
        acceptsFolder={(folder) => !holdsWorkItems(folder, repoPaths)}
        detailOf={(folder) => {
          const branch = branches.get(folder.path)
          return branch ? `⎇ ${branch}` : undefined
        }}
        worktreesOf={(folder) => worktrees.get(folder.path) ?? NO_WORKTREES}
        {...handlers}
      />
    </SidebarSection>
  )
}

function FileTree({
  title,
  roots,
  acceptsFolder,
  detailOf,
  worktreesOf,
  onOpen,
  onMove,
  onDelete,
  onCreate,
  onCopy,
  held,
  onHold,
}: {
  title: string
  /** The tree's roots, in order; the first (the home repo) starts open, the rest closed. */
  roots: TreeFolder[]
  acceptsFolder(folder: string): boolean
  detailOf(folder: TreeFolder): string | undefined
  worktreesOf(folder: TreeFolder): readonly RepoWorktree[]
  onOpen: OpenItem
  onMove: MoveItem
  onDelete: DeleteItem
  onCreate: CreateItem
  onCopy: CopyItem
  held: HeldItem | null
  onHold: (item: HeldItem | null) => void
}) {
  const [renaming, setRenaming] = useState<string | null>(null)
  const [problem, setProblem] = useState<string | null>(null)
  const [menu, setMenu] = useState<{ node: TreeNode; x: number; y: number } | null>(null)
  /** The file or folder whose Delete is waiting on its confirmation. */
  const [deleting, setDeleting] = useState<TreeNode | null>(null)
  /** The folders open, by path, kept here so a folder that is renamed or moved stays as it was. The first root starts open. */
  const [openFolders, setOpenFolders] = useState<ReadonlySet<string>>(() => new Set(roots.slice(0, 1).map((root) => root.path)))
  const draggedFolder = useRef<string | null>(null)

  /** Where New File… or New Folder… is waiting for its name, if either is. */
  const [creating, setCreating] = useState<{ folder: string; kind: 'file' | 'folder' } | null>(null)
  const closeMenu = useCallback(() => setMenu(null), [])

  const isRoot = (node: TreeNode) => roots.some((root) => root.path === node.path)
  const showProblem = (what: string) => (error: unknown) => setProblem(`${what}: ${messageOf(error)}`)

  const move = (from: string, to: string) => {
    if (from === to) return
    setProblem(null)
    onMove(from, to).then(
      () => {
        setOpenFolders((now) => new Set([...now].map((path) => pathAfterMove(path, from, to))))
        // What was cut is pasted; what was copied is followed to where it is now.
        if (held && isWithin(held.path, from)) onHold(held.cut ? null : { ...held, path: pathAfterMove(held.path, from, to) })
      },
      (error: unknown) => setProblem(`Couldn't move ${displayName(from)}: ${messageOf(error)}`),
    )
  }

  const openFolder = (folder: string) => setOpenFolders((now) => new Set([...now, folder]))

  /** Pastes what is held where `node` is. A folder pasted on itself goes beside itself, as in VS Code. */
  const paste = (node: TreeNode) => {
    if (!held) return
    const folder = node.kind === 'folder' && node.path !== held.path ? node.path : parentOf(node.path)
    openFolder(folder)
    if (!held.cut) onCopy(held.path, folder).catch(showProblem(`Couldn't copy ${displayName(held.path)}`))
    else if (parentOf(held.path) === folder) onHold(null)
    else move(held.path, movedPath(held.path, folder))
  }

  const pick = (action: FilesMenuAction, node: TreeNode) => {
    setProblem(null)
    switch (action) {
      case 'newFile':
      case 'newFolder': {
        const folder = node.kind === 'folder' ? node.path : parentOf(node.path)
        openFolder(folder)
        return setCreating({ folder, kind: action === 'newFile' ? 'file' : 'folder' })
      }
      case 'reveal':
        return void window.desktop.workspace.reveal(node.path).catch(showProblem(`Couldn't show ${label(node)}`))
      case 'vsCode':
        return void window.desktop.workspace.launchVSCode(node.path).catch(showProblem(`Couldn't open ${label(node)} in VS Code`))
      case 'copyPath':
        return void window.desktop.workspace.copyPath(node.path).catch(showProblem('Couldn’t copy the path'))
      case 'cut':
      case 'copy':
        return onHold({ path: node.path, kind: node.kind, cut: action === 'cut' })
      case 'paste':
        return paste(node)
      case 'rename':
        return setRenaming(node.path)
      case 'delete':
        return setDeleting(node)
    }
  }

  /** The roots stay put, so they are only a place to make and paste things. */
  const disabledFor = (node: TreeNode): ReadonlySet<FilesMenuAction> =>
    new Set([...(isRoot(node) ? (['cut', 'copy', 'rename', 'delete'] as const) : []), ...(held ? [] : (['paste'] as const))])

  const actions: TreeActions = {
    onOpen,
    isOpen: (folder) => openFolders.has(folder),
    toggle: (folder) =>
      setOpenFolders((now) => {
        const next = new Set(now)
        if (!next.delete(folder)) next.add(folder)
        return next
      }),
    renaming,
    startDelete: setDeleting,
    dragFolder: (path) => {
      draggedFolder.current = path
    },
    startRename: setRenaming,
    creatingIn: (folder) => (creating?.folder === folder ? creating.kind : null),
    finishCreate(name) {
      setCreating(null)
      if (!creating || name === null || name.trim() === '') return
      onCreate(creating.folder, name, creating.kind).then(({ path, kind }) => {
        if (kind) onOpen({ kind, path }, { toSide: false, preview: false })
      }, showProblem(`Couldn't make ${name.trim()}`))
    },
    isCut: (path) => held !== null && held.cut && isWithin(path, held.path),
    finishRename(node, name) {
      setRenaming(null)
      if (name === null || name.trim() === '' || name.trim() === nameEdited(node)) return
      if (/[/\\]/.test(name)) {
        setProblem('A name can’t contain / or \\.')
        return
      }
      move(node.path, (node.kind === 'folder' ? renamedFolderPath : renamedPath)(node.path, name))
    },
    dropInto(folder, data) {
      // The dragged row may be gone before its dragend, so the drop ends the drag too.
      draggedFolder.current = null
      const dragged = data.getData(FOLDER_DRAG_TYPE)
      if (dragged) {
        if (parentOf(dragged) !== folder && !isWithin(folder, dragged)) move(dragged, movedPath(dragged, folder))
        return
      }
      const item = readDraggedItem(data)
      if (!item || !('path' in item) || !canMove({ kind: item.kind, name: '', path: item.path })) return
      if (parentOf(item.path) === folder) return
      move(item.path, movedPath(item.path, folder))
    },
    showMenu: (node, x, y) => setMenu({ node, x, y }),
    // A folder is never dropped into itself or a folder inside it.
    acceptsFolder: (folder) => acceptsFolder(folder) && (draggedFolder.current === null || !isWithin(folder, draggedFolder.current)),
    detailOf,
    worktreesOf,
  }

  return (
    <>
      {problem && (
        <p role="alert" className="bg-destructive/10 text-destructive mx-2 mb-1 flex gap-2 rounded px-2 py-1">
          <span className="flex-1">{problem}</span>
          <button type="button" className="underline" onClick={() => setProblem(null)}>
            Dismiss
          </button>
        </p>
      )}
      <ul role="tree" aria-label={title}>
        {roots.map((root) => (
          <TreeItem key={`root:${root.path}`} node={root} depth={0} actions={actions} />
        ))}
      </ul>
      {/* Right-clicking the empty space below the tree is right-clicking the home repo. */}
      <div
        data-testid="files-empty-space"
        className="min-h-12 flex-1"
        onContextMenu={(event) => {
          event.preventDefault()
          if (roots[0]) actions.showMenu(roots[0], event.clientX, event.clientY)
        }}
      />
      {menu && <FilesMenu name={label(menu.node)} at={menu} disabled={disabledFor(menu.node)} onPick={(action) => pick(action, menu.node)} onClose={closeMenu} />}
      {deleting && (
        <DeleteFileDialog
          node={deleting}
          onCancel={() => setDeleting(null)}
          onDelete={async () => {
            await onDelete(deleting.path)
            if (held && isWithin(held.path, deleting.path)) onHold(null)
            setDeleting(null)
          }}
        />
      )}
    </>
  )
}

/** Delete's confirmation. The file and its `.assets` folder, or the folder and everything in it, go to the OS trash; a failure is shown here and changes nothing. */
function DeleteFileDialog({ node, onCancel, onDelete }: { node: TreeNode; onCancel: () => void; onDelete: () => Promise<void> }) {
  const [problem, setProblem] = useState<string | null>(null)
  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/20">
      <div
        role="alertdialog"
        aria-modal="true"
        aria-labelledby="delete-file-title"
        className="bg-background w-96 space-y-2 rounded border p-4 shadow-lg"
        onKeyDown={(event) => {
          if (event.key === 'Escape') onCancel()
        }}
      >
        <h2 id="delete-file-title" className="font-semibold">
          Delete {label(node)}?
        </h2>
        <p>{node.kind === 'folder' ? 'The folder and everything in it move to the trash.' : 'The file moves to the trash.'}</p>
        {problem && (
          <p role="alert" className="text-destructive">
            Couldn't delete it: {problem}
          </p>
        )}
        <div className="flex justify-end gap-2 pt-1">
          <button type="button" autoFocus className="hover:bg-muted rounded border px-3 py-0.5" onClick={onCancel}>
            Cancel
          </button>
          <button
            type="button"
            className="bg-destructive rounded px-3 py-0.5 text-white"
            onClick={() => onDelete().catch((error: unknown) => setProblem(messageOf(error)))}
          >
            Delete
          </button>
        </div>
      </div>
    </div>
  )
}

/** The field a file or folder is named in, in the tree: a new one, or in place of its label while it is renamed. Enter or leaving it takes the name; Escape cancels. */
function NameField({ initial = '', onDone }: { initial?: string; onDone: (name: string | null) => void }) {
  const [name, setName] = useState(initial)
  const done = useRef(false)
  const finish = (value: string | null) => {
    if (done.current) return
    done.current = true
    onDone(value)
  }
  return (
    <input
      aria-label="New name"
      autoFocus
      value={name}
      className="bg-background min-w-0 flex-1 rounded border px-1"
      onFocus={(event) => event.currentTarget.select()}
      onChange={(event) => setName(event.target.value)}
      onClick={(event) => event.stopPropagation()}
      onKeyDown={(event) => {
        event.stopPropagation()
        if (event.key === 'Enter') finish(name)
        if (event.key === 'Escape') finish(null)
      }}
      onBlur={() => finish(name)}
    />
  )
}

function TreeItem({ node, depth, actions }: { node: TreeNode; depth: number; actions: TreeActions }) {
  const [dropping, setDropping] = useState(false)
  const indent = { paddingLeft: `${0.75 + depth * 0.9}rem` }

  if (node.kind !== 'folder') {
    const item: OpenableItem = { kind: node.kind, path: node.path }
    // As VS Code's Explorer: a click opens a Preview tab, a double-click or Enter opens for keeps.
    const open = (event: React.MouseEvent | React.KeyboardEvent, preview: boolean) =>
      actions.onOpen(item, { toSide: opensToSide(event), preview })
    const renaming = actions.renaming === node.path && canMove(node)
    return (
      <li
        role="treeitem"
        aria-label={label(node)}
        data-kind={node.kind}
        tabIndex={0}
        draggable={!renaming}
        className={`hover:bg-muted flex cursor-default gap-1.5 py-0.5 pr-2 select-none ${actions.isCut(node.path) ? 'opacity-50' : ''}`}
        style={indent}
        onClick={(event) => {
          if (!renaming && event.detail === 1) open(event, true)
        }}
        onDoubleClick={(event) => {
          if (!renaming) open(event, false)
        }}
        onKeyDown={(event) => {
          if (renaming) return
          if (event.key === 'Enter') open(event, false)
          if (event.key === 'F2' && canMove(node)) actions.startRename(node.path)
          if (isDeleteKey(event) && canMove(node)) actions.startDelete(node)
        }}
        onContextMenu={(event) => {
          if (!canMove(node)) return
          event.preventDefault()
          actions.showMenu(node, event.clientX, event.clientY)
        }}
        onDragStart={(event) => {
          event.dataTransfer.setData(ITEM_DRAG_TYPE, JSON.stringify(item))
          event.dataTransfer.effectAllowed = 'move'
        }}
      >
        <span aria-hidden className="text-muted-foreground w-3 text-center">
          {MARKERS[node.kind]}
        </span>
        {renaming ? (
          <NameField initial={nameEdited(node)} onDone={(name) => actions.finishRename(node, name)} />
        ) : (
          <span className="truncate">{label(node)}</span>
        )}
      </li>
    )
  }

  const open = actions.isOpen(node.path)
  const creating = actions.creatingIn(node.path)
  // The roots, the home repo and each Repo, are not the tree's to move, rename or delete.
  const movable = depth > 0
  const detail = actions.detailOf(node)
  return (
    <li
      role="treeitem"
      aria-label={node.name}
      aria-expanded={open}
      data-kind="folder"
      data-drop-target={dropping || undefined}
      className={dropping ? 'bg-accent' : undefined}
      onDragEnter={(event) => {
        if (acceptsDrop(actions, node.path, event)) setDropping(true)
      }}
      onDragLeave={(event) => {
        if (!event.currentTarget.contains(event.relatedTarget as Node | null)) setDropping(false)
      }}
      onDragOver={(event) => {
        if (!acceptsDrop(actions, node.path, event)) return
        // This folder takes it, not the one around it.
        event.preventDefault()
        event.stopPropagation()
      }}
      onDrop={(event) => {
        setDropping(false)
        if (!acceptsDrop(actions, node.path, event)) return
        event.preventDefault()
        event.stopPropagation()
        actions.dropInto(node.path, event.dataTransfer)
      }}
    >
      {movable && actions.renaming === node.path ? (
        <div className="flex w-full gap-1.5 py-0.5 pr-2" style={indent}>
          <span aria-hidden className="text-muted-foreground w-3 text-center">
            {open ? '▾' : '▸'}
          </span>
          <NameField initial={nameEdited(node)} onDone={(name) => actions.finishRename(node, name)} />
        </div>
      ) : (
        <button
          type="button"
          draggable={movable}
          className={`hover:bg-muted flex w-full gap-1.5 py-0.5 pr-2 text-left ${actions.isCut(node.path) ? 'opacity-50' : ''}`}
          style={indent}
          onClick={() => actions.toggle(node.path)}
          onKeyDown={(event) => {
            if (!movable) return
            if (event.key === 'F2') actions.startRename(node.path)
            if (isDeleteKey(event)) actions.startDelete(node)
          }}
          onContextMenu={(event) => {
            event.preventDefault()
            actions.showMenu(node, event.clientX, event.clientY)
          }}
          onDragStart={(event) => {
            event.dataTransfer.setData(FOLDER_DRAG_TYPE, node.path)
            event.dataTransfer.effectAllowed = 'move'
            actions.dragFolder(node.path)
          }}
          onDragEnd={() => actions.dragFolder(null)}
        >
          <span aria-hidden className="text-muted-foreground w-3 text-center">
            {open ? '▾' : '▸'}
          </span>
          <span className="truncate">{node.name}</span>
          {detail && <span className="text-muted-foreground ml-auto truncate text-xs">{detail}</span>}
          {node.unavailable && <span className="text-muted-foreground ml-auto text-xs">unavailable</span>}
        </button>
      )}
      {open && (
        <ul role="group">
          {creating && (
            <li role="none" className="flex gap-1.5 py-0.5 pr-2" style={{ paddingLeft: `${0.75 + (depth + 1) * 0.9}rem` }}>
              <span aria-hidden className="text-muted-foreground w-3 text-center">
                {creating === 'folder' ? '▸' : MARKERS.note}
              </span>
              <NameField onDone={actions.finishCreate} />
            </li>
          )}
          {actions.worktreesOf(node).map((worktree) => (
            <WorktreeItem key={`worktree:${worktree.path}`} worktree={worktree} depth={depth + 1} />
          ))}
          {node.children.map((child) => (
            <TreeItem key={child.path} node={child} depth={depth + 1} actions={actions} />
          ))}
        </ul>
      )}
    </li>
  )
}

/** A worktree of a Repo, listed inside it by its Workspace-relative folder and branch. */
function WorktreeItem({ worktree, depth }: { worktree: RepoWorktree; depth: number }) {
  return (
    <li
      role="treeitem"
      aria-label={worktree.path}
      data-kind="worktree"
      tabIndex={0}
      title={`Worktree at ${worktree.path}`}
      className="flex cursor-default gap-1.5 py-0.5 pr-2 select-none"
      style={{ paddingLeft: `${0.75 + depth * 0.9}rem` }}
    >
      <span aria-hidden className="text-muted-foreground w-3 text-center">
        ⑂
      </span>
      <span className="truncate">{worktree.path}</span>
      {worktree.branch && <span className="text-muted-foreground ml-auto truncate text-xs">⎇ {worktree.branch}</span>}
    </li>
  )
}
