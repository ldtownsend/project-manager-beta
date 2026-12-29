import type { DockviewApi } from 'dockview-react'
import { useEffect, useLayoutEffect, useRef, useState } from 'react'
import type { RepoTree, TreeFolder, WorkspaceInfo, WorkspaceLayout } from '../../shared/api'
import { ActivityBar, SIDE_VIEWS, type SideView } from './ActivityBar'
import { useBrowserShortcuts } from './browser/useBrowserShortcuts'
import { useEndChatsOnClose } from './chat/useEndChatsOnClose'
import { ClaudeSessions } from './ClaudeSessions'
import { FilesSection, type HeldItem, type OpenItem } from './FilesSection'
import { copyWorkspaceItem, createWorkspaceItem, deleteWorkspaceFile, moveWorkspaceFile } from './moveFile'
import { QuickOpen } from './search/QuickOpen'
import { ReadAloudNotice } from './readAloud/ReadAloudNotice'
import { ReadAloudPlayer } from './readAloud/ReadAloudPlayer'
import { readTab } from './readAloud/readAloud'
import { readAloudKeyCommands, useReadAloudKeys } from './readAloud/useReadAloudKeys'
import { openAtMatch } from './search/reveal'
import { SearchView } from './search/SearchView'
import { useSearchRequests } from './search/searchRequest'
import { tagQuery, useShowNotesWithTag } from './search/tagSearch'
import { SidebarResizer } from './SidebarResizer'
import { clampSidebarWidth } from './sidebarWidth'
import { useDrawCanvas } from './shell/drawCanvas'
import { useOpenInApp } from './shell/openInApp'
import { DownloadToasts } from './browser/DownloadToasts'
import { Shell } from './shell/Shell'
import { TitleBar } from './shell/TitleBar'
import { showSession, useClaudeSessions } from './shell/sessions'
import { publishRepos } from './shell/repoStore'
import { cwdChoices } from './shell/tabCwd'
import { openItem, openNewChat, openNewTerminal, openSettings } from './shell/tabs'
import { shellCommands, useShellCommands, type ShellCommand } from './shell/useShellCommands'
import { useApplyCommandBindings } from './settings/useApplyCommandBindings'
import { followDraft } from './workItems/useWorkItems'
import type { PanelParams } from './shell/items'
import { ImportWorkItems } from './workItems/ImportWorkItems'
import { WorkItemsTree } from './workItems/WorkItemsTree'
import { publishWorkspaceName } from './shell/workspaceName'
import { latestOnly, useWorkspaceChanges } from './workspaceChanges'

const SAVE_DELAY_MS = 300

export function WorkspaceWindow({ workspace }: { workspace: WorkspaceInfo }) {
  const [tree, setTree] = useState<TreeFolder | null>(null)
  const [repos, setRepos] = useState<RepoTree[]>([])
  const [branch, setBranch] = useState<string | null>(null)
  // undefined while the saved layout loads; the tab area waits for it so it can restore in one go.
  const [savedLayout, setSavedLayout] = useState<WorkspaceLayout | null | undefined>(undefined)
  /** dockview's API for the tab area, once it's ready. */
  const [tabArea, setTabArea] = useState<DockviewApi | null>(null)
  const [view, setView] = useState<SideView>('explorer')
  const [sidebarHidden, setSidebarHidden] = useState(false)
  /** The Sidebar's width, dragged from its right edge (Work Item 211). */
  const [sidebarWidth, setSidebarWidth] = useState(() => clampSidebarWidth(undefined))
  const sidebarElement = useRef<HTMLElement>(null)
  /** The Sidebar sections collapsed from their headers, by title (Work Item 181). */
  const [collapsedSections, setCollapsedSections] = useState<readonly string[]>([])
  const toggleSection = (title: string) =>
    setCollapsedSections((now) => (now.includes(title) ? now.filter((t) => t !== title) : [...now, title]))
  /** What the Files tree's Cut or Copy took, kept here so it outlasts a look at another view (Work Item 183). */
  const [held, setHeld] = useState<HeldItem | null>(null)
  const [quickOpen, setQuickOpen] = useState(false)
  /** Counts ⌘⇧F presses, each of which puts the cursor in the Search view's box. */
  const [searchFocus, setSearchFocus] = useState(0)
  /**
   * A query for the Search view to show: a tag's (Work Item 212) or a note's
   * Search for "…" (Work Item 217). A new `n` asks again, so the same query searches again.
   */
  const [searchQuery, setSearchQuery] = useState<{ query: string; n: number }>()
  const [showSearchFor] = useState(() => (query: string) => {
    setView('search')
    setSidebarHidden(false)
    setSearchQuery((asked) => ({ query, n: (asked?.n ?? 0) + 1 }))
  })
  useSearchRequests(showSearchFor)

  // The tree follows the folder watcher; a refresh asked for mid-read runs again after it, so it ends current.
  // Each Repo's tree is built under its own .gitignore, so it refreshes beside the Workspace tree.
  const [refreshTree] = useState(() =>
    latestOnly(() =>
      Promise.all([window.desktop.workspace.tree(), window.desktop.workspace.repoTrees()]).then(([next, nextRepos]) => {
        setTree(next)
        setRepos(nextRepos)
        publishRepos(nextRepos)
      }),
    ),
  )
  useWorkspaceChanges(refreshTree)
  // The home repo goes by the Workspace's name on the Board and in the Work Items views (Work Items 130, 131).
  useLayoutEffect(() => publishWorkspaceName(workspace.name), [workspace.name])

  useEffect(() => {
    // The branch isn't watched (.git is ignored), so it refreshes when the window regains focus, as does the tree.
    const refresh = () => {
      refreshTree()
      void window.desktop.workspace.gitBranch().then(setBranch)
    }
    refresh()
    window.addEventListener('focus', refresh)
    return () => window.removeEventListener('focus', refresh)
  }, [refreshTree])

  useEffect(() => {
    void window.desktop.layout.load().then((layout) => {
      setSidebarHidden(layout?.sidebarHidden ?? false)
      setSidebarWidth(clampSidebarWidth(layout?.sidebarWidth))
      setCollapsedSections(layout?.collapsedSections ?? [])
      setSavedLayout(layout)
    })
  }, [])

  useEffect(() => window.desktop.on('workItems.sync.changed', event => {
    if (!tabArea || !event.rekeyed) return
    const follow = (path: string) => followDraft(path, event)
    // Only a tab naming the draft changes: updating the rest would re-render (and re-save) every tab on each create.
    const moves = (paths: readonly (string | undefined)[]) => paths.some(path => path !== undefined && follow(path) !== path)
    for (const panel of tabArea.panels) {
      const { item, workItemHistory: history, board } = (panel.params ?? {}) as PanelParams
      if (item?.kind === 'workItem' && moves([item.path, ...(history?.back ?? []), ...(history?.forward ?? [])])) {
        panel.api.updateParameters({
          item: { ...item, path: follow(item.path) },
          ...(history && { workItemHistory: { back: history.back.map(follow), forward: history.forward.map(follow) } }),
        } satisfies PanelParams)
      }
      const parent = board?.filter?.parent
      if (board && moves([board.family, typeof parent === 'string' ? parent : undefined])) {
        panel.api.updateParameters({ board: {
          ...board, ...(board.family && { family: follow(board.family) }),
          ...(typeof parent === 'string' && { filter: { ...board.filter, parent: follow(parent) } }),
        } } satisfies PanelParams)
      }
    }
  }), [tabArea])

  const sessions = useClaudeSessions(tabArea)
  useEndChatsOnClose(tabArea)
  useLayoutSaving(tabArea, sidebarHidden, collapsedSections, sidebarWidth)
  const toggleSidebar = () => setSidebarHidden((hidden) => !hidden)
  useShowNotesWithTag((tag) => showSearchFor(tagQuery(tag)))
  const showSearch: ShellCommand = {
    command: 'app.search',
    run: () => {
      setView('search')
      setSidebarHidden(false)
      setSearchFocus((n) => n + 1)
    },
  }
  // ⌘, and the gear: the window's Settings Tab (Work Item 157).
  const showSettings: ShellCommand = {
    command: 'app.settings',
    enabled: () => tabArea !== null,
    run: () => {
      if (tabArea) openSettings(tabArea)
    },
  }
  // ⌘⇧U reads the active Tab aloud from the top (Work Item 148).
  const readAloudCommand: ShellCommand = { command: 'app.read-aloud', run: () => void readTab(tabArea?.activePanel?.id) }
  // ⌘⌥U reads it from the caret, or only the selection (Work Item 149).
  const readAloudHereCommand: ShellCommand = { command: 'app.read-aloud-here', run: () => void readTab(tabArea?.activePanel?.id, 'here') }
  useShellCommands(tabArea, toggleSidebar, [{ command: 'app.quick-open', run: () => setQuickOpen(true) }, showSearch, showSettings, readAloudCommand, readAloudHereCommand])
  // While a read is under way: skip forward and back, Escape, and the OS media controls (Work Item 151).
  useReadAloudKeys(tabArea)
  useBrowserShortcuts()
  // This machine's shortcuts (Work Item 163), applied to the registry; ⌘P and the title bar read them through `useCommandBindings`.
  useApplyCommandBindings()
  useOpenInApp(tabArea)
  useDrawCanvas()

  const open: OpenItem = (item, options) => {
    if (tabArea) openItem(tabArea, item, options)
  }

  function selectView(next: SideView) {
    if (next === view) setSidebarHidden(!sidebarHidden)
    else {
      setView(next)
      setSidebarHidden(false)
    }
  }

  const viewLabel = SIDE_VIEWS.find((v) => v.id === view)!.label

  return (
    <div className="grid h-full grid-cols-[auto_auto_1fr] grid-rows-[auto_auto_1fr_auto]">
      <div className="col-span-3"><ImportWorkItems home={workspace.name} /></div>
      <TitleBar
        onOpenAnything={() => setQuickOpen(true)}
        onOpenSettings={showSettings.run}
        right={
          <>
            <ReadAloudNotice
              onOpenSettings={() => {
                // Read aloud is set up on the Settings Tab's Speech section (Work Item 157).
                if (tabArea) openSettings(tabArea, 'speech')
              }}
            />
            {/* The player (Work Item 150): its file name goes back to the Tab being read. */}
            <ReadAloudPlayer onShowTab={(tabId) => tabArea?.getPanel(tabId)?.api.setActive()} />
          </>
        }
      />
      <ActivityBar view={view} sidebarHidden={sidebarHidden} onSelect={selectView} />
      {/* The Sidebar and its draggable right edge, which sits over the border and stays put as the Sidebar scrolls. */}
      <div hidden={sidebarHidden} className="relative min-h-0">
        <aside
          ref={sidebarElement}
          aria-label={viewLabel}
          style={{ width: sidebarWidth }}
          className="border-border bg-muted/50 h-full overflow-auto border-r py-2"
        >
          {/* As tall as the Sidebar, so the Files section can fill what is left. */}
          <div className="flex min-h-full flex-col">
            <h2 className="text-muted-foreground px-3 pb-1 text-xs font-semibold tracking-wide uppercase">{viewLabel}</h2>
            {view === 'explorer' ? (
              <>
                <ClaudeSessions
                  sessions={sessions}
                  collapsed={collapsedSections.includes('Claude Sessions')}
                  onToggle={() => toggleSection('Claude Sessions')}
                  onShow={(session) => tabArea && showSession(tabArea, session)}
                  cwdChoices={cwdChoices(workspace.name, repos)}
                  onNewTerminal={(cwd) => tabArea && openNewTerminal(tabArea, cwd)}
                  onNewChat={(cwd) => tabArea && openNewChat(tabArea, cwd)}
                />
                {tree && (
                  <FilesSection
                    home={{ name: workspace.name, branch, tree }}
                    repos={repos}
                    collapsed={collapsedSections.includes('Files')}
                    onToggle={() => toggleSection('Files')}
                    onOpen={open}
                    onMove={(from, to) => moveWorkspaceFile(tabArea, from, to)}
                    onDelete={(path) => deleteWorkspaceFile(tabArea, path)}
                    onCreate={createWorkspaceItem}
                    onCopy={copyWorkspaceItem}
                    held={held}
                    onHold={setHeld}
                  />
                )}
              </>
            ) : view === 'workItems' ? (
              <WorkItemsTree onOpen={open} />
            ) : null}
            {/* Kept mounted while hidden, so the query and results are still there on coming back. */}
            <div hidden={view !== 'search'}>
              <SearchView
                focusRequest={searchFocus}
                queryRequest={searchQuery}
                onOpen={(item, reveal, { toSide }) => tabArea && openAtMatch(tabArea, item, reveal, { toSide })}
              />
            </div>
          </div>
        </aside>
        <SidebarResizer sidebar={sidebarElement} width={sidebarWidth} onResize={setSidebarWidth} />
      </div>
      <main className={`pm-shell min-w-0 ${sidebarHidden ? 'col-span-2' : ''}`}>
        {savedLayout !== undefined && <Shell savedLayout={savedLayout?.dockview} firstLaunch={savedLayout === null} onReady={setTabArea} />}
      </main>
      <DownloadToasts />
      <QuickOpen
        open={quickOpen}
        onOpenChange={setQuickOpen}
        tabArea={tabArea}
        tree={tree}
        commands={[...shellCommands(tabArea, toggleSidebar), showSearch, showSettings, readAloudCommand, readAloudHereCommand, ...readAloudKeyCommands]}
      />
      <footer
        aria-label="Status bar"
        className="border-border bg-muted text-muted-foreground col-span-3 flex gap-4 border-t px-3 py-1 text-xs"
      >
        <span data-testid="status-workspace">{workspace.name}</span>
        {branch && <span data-testid="status-branch">⎇ {branch}</span>}
        <span data-testid="status-sessions" className="ml-auto">
          {sessions.length} Claude {sessions.length === 1 ? 'Session' : 'Sessions'}
        </span>
      </footer>
    </div>
  )
}

/** Saves tabs, splits, the Sidebar's visibility, width and collapsed sections for this Workspace shortly after each change, and on close. */
function useLayoutSaving(api: DockviewApi | null, sidebarHidden: boolean, collapsedSections: readonly string[], sidebarWidth: number) {
  const sidebarRef = useRef({ sidebarHidden, collapsedSections, sidebarWidth })
  const saveRef = useRef<() => void>(() => {})

  useEffect(() => {
    if (!api) return
    let timer: ReturnType<typeof setTimeout> | undefined
    const save = () => {
      clearTimeout(timer)
      timer = undefined
      const { sidebarHidden, collapsedSections, sidebarWidth } = sidebarRef.current
      const layout: WorkspaceLayout = { version: 1, dockview: api.toJSON(), sidebarHidden, collapsedSections: [...collapsedSections], sidebarWidth }
      void window.desktop.layout.save(layout)
    }
    const saveSoon = () => {
      clearTimeout(timer)
      timer = setTimeout(save, SAVE_DELAY_MS)
    }
    const flush = () => {
      if (timer !== undefined) save()
    }
    saveRef.current = saveSoon
    const changes = api.onDidLayoutChange(saveSoon)
    window.addEventListener('pagehide', flush)
    return () => {
      flush()
      changes.dispose()
      window.removeEventListener('pagehide', flush)
    }
  }, [api])

  useEffect(() => {
    const now = sidebarRef.current
    if (now.sidebarHidden === sidebarHidden && now.collapsedSections === collapsedSections && now.sidebarWidth === sidebarWidth) return
    sidebarRef.current = { sidebarHidden, collapsedSections, sidebarWidth }
    saveRef.current()
  }, [sidebarHidden, collapsedSections, sidebarWidth])
}
