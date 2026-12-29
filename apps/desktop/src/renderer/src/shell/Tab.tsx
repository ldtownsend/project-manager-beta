import type { DockviewApi, IDockviewHeaderActionsProps, IDockviewPanelHeaderProps, IWatermarkPanelProps } from 'dockview-react'
import { useEffect, useRef, useState } from 'react'
import type { PanelParams } from './items'
import { useRepos } from './repoStore'
import { cwdLabel } from './tabCwd'
import { useTabDeleted, useTabFavicon } from './tabStatus'
import { openInEmptyArea, openNewTab } from './tabs'
import { NewTabChoices } from './panels'
import { WorkItemTypeIconFor } from '../workItems/WorkItemTypeIcon'
import { KIND_MARKS, type MarkedKind } from './marks'
import { useReadAloudState } from '../readAloud/readAloud'

/** Work Item and Browser Tabs show their own icon, the type's or the page's, in place of a mark. */
const OWN_ICON = new Set(['workItem', 'browser'])

/**
 * The app's own tab. dockview's wrapper around it already carries the tab role,
 * the title as its label and drag handling. The title is read through
 * `onDidTitleChange`: a custom tab reading it from props goes stale (#15).
 */
export function Tab({ api, containerApi, params }: IDockviewPanelHeaderProps<PanelParams>) {
  const preview = params.preview === true
  const [title, setTitle] = useState(api.title ?? '')
  const [isActive, setIsActive] = useState(containerApi.activePanel?.id === api.id)
  const deleted = useTabDeleted(api.id)
  const favicon = useTabFavicon(api.id)
  // A Chat or Terminal in a Repo shows the Repo and its branch beside its title (Work Item 61).
  const item = params.item
  const cwd = cwdLabel(useRepos(), item?.kind === 'chat' || item?.kind === 'terminal' ? item.cwd : undefined)
  // The Tab being read aloud carries a speaker mark; only one read plays at a time, so only one Tab does (Work Item 150).
  const reading = useReadAloudState()
  const beingRead = reading.status !== 'idle' && reading.tabId === api.id

  useEffect(() => {
    const titles = api.onDidTitleChange((event) => setTitle(event.title))
    const active = containerApi.onDidActivePanelChange((event) => setIsActive(event.panel?.id === api.id))
    return () => {
      titles.dispose()
      active.dispose()
    }
  }, [api, containerApi])

  return (
    <div
      data-active-tab={isActive || undefined}
      className="group/tab flex h-full items-center gap-1 pr-1 pl-3"
      // Middle-click closes, as in a browser or VS Code. Stop the browser's autoscroll first.
      onMouseDown={(event) => {
        if (event.button === 1) event.preventDefault()
      }}
      onAuxClick={(event) => {
        if (event.button === 1) api.close()
      }}
      // Double-click keeps a Preview tab, as in VS Code.
      onDoubleClick={() => {
        if (preview) api.updateParameters({ preview: undefined })
      }}
    >
      {item?.kind === 'workItem' && <WorkItemTypeIconFor path={item.path} />}
      {item && item.kind in KIND_MARKS && !OWN_ICON.has(item.kind) && (
        <span data-tab-mark aria-hidden className="text-muted-foreground w-3.5 shrink-0 text-center">
          {KIND_MARKS[item.kind as MarkedKind]}
        </span>
      )}
      {favicon && <img data-tab-favicon src={favicon} alt="" className="size-4 shrink-0" />}
      <span
        data-tab-title
        data-deleted={deleted || undefined}
        data-preview={preview || undefined}
        title={deleted ? 'Deleted on disk' : preview ? 'Preview: double-click to keep' : undefined}
        className={`max-w-48 truncate ${deleted ? 'text-muted-foreground line-through' : ''} ${preview ? 'italic' : ''}`}
      >
        {title}
      </span>
      {beingRead && (
        <span data-tab-reading role="img" aria-label="Being read aloud" title="Being read aloud" className="text-muted-foreground flex shrink-0 items-center">
          <svg aria-hidden viewBox="0 0 24 24" className="size-3.5" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round">
            <path d="M4 9.5v5h3.5L12 18V6L7.5 9.5H4z" />
            <path d="M15.5 9a4 4 0 0 1 0 6M18 6.5a7.5 7.5 0 0 1 0 11" />
          </svg>
        </span>
      )}
      {cwd && (
        <span data-tab-cwd className="text-muted-foreground max-w-32 truncate text-xs">
          {cwd}
        </span>
      )}
      <button
        type="button"
        aria-label={`Close ${title}`}
        tabIndex={-1}
        className="text-muted-foreground hover:bg-muted invisible flex size-5 items-center justify-center rounded group-hover/tab:visible in-[.dv-active-tab]:visible"
        onPointerDown={(event) => event.stopPropagation()}
        onClick={(event) => {
          event.stopPropagation()
          api.close()
        }}
      >
        ×
      </button>
    </div>
  )
}

/** The **+** at the end of every tab strip: a New tab page in that group. */
export function NewTabButton({ containerApi, group }: IDockviewHeaderActionsProps) {
  return (
    <button
      type="button"
      aria-label="New tab"
      title="New tab"
      className="text-muted-foreground hover:bg-muted hover:text-foreground mx-1 flex h-full w-7 items-center justify-center text-base"
      onClick={() => openNewTab(containerApi, group)}
    >
      +
    </button>
  )
}

/** How many frames to keep trying to focus the empty area's filter box, as `useFocusWhenActive` does. */
const FOCUS_FRAMES = 10

/**
 * Shown when every tab is closed, and in a Tab group with no tab: the New tab page's choices, so picking
 * something takes one step (Work Item 209). What's picked opens here, in this group if there is one.
 */
export function EmptyTabArea({ containerApi, group }: IWatermarkPanelProps) {
  const filterBox = useRef<HTMLInputElement>(null)
  useFocusInEmptyArea(containerApi, group, () => filterBox.current)
  return (
    <div className="flex h-full justify-center overflow-auto p-10">
      <div className="w-[32rem] space-y-6">
        <p className="text-muted-foreground">No tabs open. Pick something below, or choose a note, canvas or Work Item in the Explorer.</p>
        <NewTabChoices
          filterRef={filterBox}
          open={(item) => openInEmptyArea(containerApi, item, group)}
          activeTab={() => undefined}
        />
      </div>
    </div>
  )
}

/**
 * Focuses the empty area's filter box when it appears, and when its group is picked again. Only while
 * its group (if any) is the active one, and only when focus is nowhere or already in the tab area: the
 * last tab closing as the Explorer deletes its file leaves focus in the Explorer.
 */
function useFocusInEmptyArea(containerApi: DockviewApi, group: IWatermarkPanelProps['group'], target: () => HTMLElement | null) {
  const latest = useRef(target)
  latest.current = target
  useEffect(() => {
    let frame = 0
    const attempt = (left: number) => {
      frame = requestAnimationFrame(() => {
        if (group && !group.api.isActive) return
        const element = latest.current()
        if (!element) return
        const focused = document.activeElement
        const free = !focused || focused === document.body || inTabArea(containerApi, focused)
        if (!free) return
        element.focus()
        if (document.activeElement !== element && left > 1) attempt(left - 1)
      })
    }
    const later = () => {
      cancelAnimationFrame(frame)
      attempt(FOCUS_FRAMES)
    }
    const activation = group?.api.onDidActiveChange((event) => {
      if (event.isActive) later()
      else cancelAnimationFrame(frame)
    })
    later()
    return () => {
      cancelAnimationFrame(frame)
      activation?.dispose()
    }
  }, [containerApi, group])
}

/** In a Tab group (its tab bar or empty area) or a tab's content, which dockview keeps apart from the groups. */
function inTabArea(api: DockviewApi, element: Element) {
  return api.groups.some((group) => group.element.contains(element)) || api.panels.some((panel) => panel.view.content.element.contains(element))
}
