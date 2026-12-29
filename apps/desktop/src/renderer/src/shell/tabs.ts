import { positionToDirection, type DockviewApi, type DockviewGroupPanel, type IDockviewGroupPanel, type IDockviewPanel, type Position } from 'dockview-react'
import type { PastSession } from '../../../shared/api'
import { browserTitle } from '../../../shared/browser'
import { isWithin } from '../../../shared/tree'
import { pathAfterMove } from '../explorerPaths'
import { followed, historyAfterMove, NO_HISTORY, wentBack, wentForward } from './workItemHistory'
import { fileTitle, newChatItem, newSettingsItem, newTerminalItem, sameItem, type OpenableItem, type PanelParams, type SettingsItem } from './items'

// The tab-opening rule shared by the Explorer, the New tab page, and later the
// Board, Search and ⌘P: click opens in the current group or jumps to the tab
// already holding the item; ⌘-click opens to the side, splitting if needed.

/** Panel components, by name. Files without their own module yet open as a read-only text view. */
export const PANEL = {
  file: 'file',
  note: 'note',
  newTab: 'newTab',
  terminal: 'terminal',
  chat: 'chat',
  board: 'board',
  canvas: 'canvas',
  pdf: 'pdf',
  browser: 'browser',
  calendar: 'calendar',
  spreadsheet: 'spreadsheet',
  settings: 'settings',
} as const

const newId = () => crypto.randomUUID()

export function findItemTab(api: DockviewApi, item: OpenableItem): IDockviewPanel | undefined {
  return api.panels.find((panel) => sameItem((panel.params as PanelParams | undefined)?.item, item))
}

export function itemPanel(api: DockviewApi, item: OpenableItem) {
  const params = { item } satisfies PanelParams
  if (item.kind === 'terminal') return { id: newId(), component: PANEL.terminal, title: nextTerminalTitle(api), params }
  // A Chat is renamed after its first message.
  if (item.kind === 'chat') return { id: newId(), component: PANEL.chat, title: 'Chat', params }
  if (item.kind === 'board') return { id: newId(), component: PANEL.board, title: 'Board', params }
  if (item.kind === 'calendar') return { id: newId(), component: PANEL.calendar, title: 'Calendar', params }
  if (item.kind === 'settings') return { id: newId(), component: PANEL.settings, title: 'Settings', params }
  // A Browser Tab is titled after its page once it loads.
  if (item.kind === 'browser') return { id: newId(), component: PANEL.browser, title: browserTitle(item.url), params }
  if (item.kind === 'canvas') return { id: newId(), component: PANEL.canvas, title: fileTitle(item), params }
  if (item.kind === 'pdf') return { id: newId(), component: PANEL.pdf, title: fileTitle(item), params }
  if (item.kind === 'spreadsheet') return { id: newId(), component: PANEL.spreadsheet, title: fileTitle(item), params }
  // A Work Item is a note with rules: the same editor, saving through the Work Item check.
  const component = item.kind === 'note' || item.kind === 'workItem' ? PANEL.note : PANEL.file
  return { id: newId(), component, title: fileTitle(item), params }
}

/** Terminals are numbered from 1, reusing the lowest number no open Terminal has. */
function nextTerminalTitle(api: DockviewApi): string {
  const taken = new Set(terminalTabs(api).map((panel) => panel.title))
  let n = 1
  while (taken.has(`Terminal ${n}`)) n++
  return `Terminal ${n}`
}

export function newTabPanel() {
  return { id: newId(), component: PANEL.newTab, title: 'New Tab', params: {} satisfies PanelParams }
}

function groupRightOf(api: DockviewApi, group: DockviewGroupPanel) {
  return api.adjacentGroupInDirection(group, 'right') as DockviewGroupPanel | undefined
}

/** The group to the right of the active one, if any; otherwise a new split to its right. */
function sidePosition(api: DockviewApi) {
  const active = api.activeGroup
  if (!active) return undefined
  const neighbour = groupRightOf(api, active)
  return neighbour ? { referenceGroup: neighbour } : { referenceGroup: active, direction: 'right' as const }
}

export interface OpenOptions {
  /** ⌘-click: to the side. */
  toSide?: boolean
  /** A single click: as a Preview tab, taking the place of the group's current one. */
  preview?: boolean
}

export function openItem(api: DockviewApi, item: OpenableItem, { toSide = false, preview = false }: OpenOptions = {}) {
  // Asked for "the Board" or "the Calendar" (from the Explorer or ⌘P), go to the one used last rather than pile up another.
  // Settings is one tab per window: asked for again, it refocuses and shows the section asked for (Work Item 157).
  const existing =
    findItemTab(api, item) ??
    (item.kind === 'board'
      ? lastActive(api, boardTabs(api))
      : item.kind === 'calendar'
        ? lastActive(api, panelsOfKind(api, 'calendar'))
        : item.kind === 'settings'
          ? panelsOfKind(api, 'settings')[0]
          : undefined)
  if (existing) {
    if (item.kind === 'settings') showSettingsSection(existing, item.section)
    // Opened again for keeps (a double-click, or from anywhere but a single click): its Preview tab stays.
    if (!preview) keepTab(existing)
    // ⌘-click on a tab sharing the active group with others moves it to the side.
    if (toSide && existing.group === api.activeGroup && existing.group.panels.length > 1) {
      const neighbour = groupRightOf(api, existing.group)
      existing.api.moveTo(neighbour ? { group: neighbour } : { group: existing.group, position: 'right' })
    } else {
      existing.api.setActive()
    }
    return
  }
  const position = toSide ? sidePosition(api) : api.activeGroup ? { referenceGroup: api.activeGroup } : undefined
  const panel = itemPanel(api, item)
  if (!preview) {
    api.addPanel({ ...panel, ...(position ? { position } : {}) })
    return
  }
  // A Preview takes the place of the Preview its group already has, if any.
  const group = position && 'referenceGroup' in position && !('direction' in position) ? position.referenceGroup : undefined
  const current = group ? previewTab(group) : undefined
  const params = { ...panel.params, preview: true as const } satisfies PanelParams
  if (current && group) {
    api.addPanel({ ...panel, params, position: { referenceGroup: group, index: group.panels.indexOf(current) } })
    current.api.close()
  } else {
    api.addPanel({ ...panel, params, ...(position ? { position } : {}) })
  }
}

/** Switches an open Settings Tab to `section`; its item keeps its id, so the saved layout restores it there. */
function showSettingsSection(panel: IDockviewPanel, section: SettingsItem['section']) {
  const params = panel.params as PanelParams | undefined
  const item = params?.item
  if (item?.kind !== 'settings' || item.section === section) return
  panel.api.updateParameters({ ...params, item: { ...item, section } } satisfies PanelParams)
}

/** ⌘, and the gear in the title bar: the window's Settings Tab, on `section` when one is asked for (Work Item 157). */
export function openSettings(api: DockviewApi, section?: SettingsItem['section']) {
  const open = panelsOfKind(api, 'settings')[0]
  const current = (open?.params as PanelParams | undefined)?.item
  // Asked for Settings without a section, an open tab stays on the one it shows.
  openItem(api, newSettingsItem(section ?? (current?.kind === 'settings' ? current.section : undefined)))
}

/** The Preview tab in `group`, if it has one. */
export function previewTab(group: DockviewGroupPanel): IDockviewPanel | undefined {
  return group.panels.find((panel) => (panel.params as PanelParams | undefined)?.preview)
}

/** Keeps a Preview tab: it is an ordinary tab from here on. */
export function keepTab(panel: IDockviewPanel) {
  if ((panel.params as PanelParams | undefined)?.preview) panel.api.updateParameters({ preview: undefined })
}

/**
 * The app renamed or moved a file: its open tabs now hold the new path and
 * show the new name. The panels stay as they are, so each keeps its editor,
 * history and place.
 */
export function followMove(api: DockviewApi, from: string, to: string) {
  for (const panel of api.panels) {
    const params = panel.params as PanelParams | undefined
    // A Work Item tab's back and forward follow it too (Work Item 189).
    if (params?.workItemHistory)
      panel.api.updateParameters({ workItemHistory: historyAfterMove(params.workItemHistory, from, to) } satisfies PanelParams)
    const item = params?.item
    if (!item || !('path' in item) || !isWithin(item.path, from)) continue
    const moved = { ...item, path: pathAfterMove(item.path, from, to) }
    panel.api.updateParameters({ item: moved } satisfies PanelParams)
    // A Work Item's tab is titled `#42 Title` by its view, not after its file name.
    if (moved.kind !== 'workItem') panel.api.setTitle(fileTitle(moved))
  }
}

/** The app deleted a file, or a folder with the files in it: their open tabs close, rather than showing Deleted on disk. */
export function closeFileTabs(api: DockviewApi, path: string) {
  for (const panel of [...api.panels]) {
    const item = (panel.params as PanelParams | undefined)?.item
    if (item && 'path' in item && isWithin(item.path, path)) panel.api.close()
  }
}

/** Opens a New tab page in `group`, or the active group. */
export function openNewTab(api: DockviewApi, group: DockviewGroupPanel | undefined = api.activeGroup) {
  api.addPanel({ ...newTabPanel(), ...(group ? { position: { referenceGroup: group } } : {}) })
}

/** What's picked in the empty tab area opens there, in `group` when the area is an empty group (Work Item 209), or goes to the tab already holding it. */
export function openInEmptyArea(api: DockviewApi, item: OpenableItem, group?: IDockviewGroupPanel) {
  const existing = findItemTab(api, item)
  if (existing) {
    existing.api.setActive()
    return
  }
  api.addPanel({ ...itemPanel(api, item), ...(group ? { position: { referenceGroup: group.id } } : {}) })
}

/** What's picked on a New tab page takes its place, or the New tab gives way to the tab already holding it. */
export function replaceNewTab(api: DockviewApi, newTab: IDockviewPanel, item: OpenableItem) {
  const existing = findItemTab(api, item)
  if (existing) {
    newTab.api.close()
    existing.api.setActive()
    return
  }
  const group = newTab.group
  api.addPanel({ ...itemPanel(api, item), position: { referenceGroup: group, index: group.panels.indexOf(newTab) } })
  newTab.api.close()
}

/** An Explorer item dropped on the tab area: into a group, or onto an edge to split. */
export function dropItem(api: DockviewApi, item: OpenableItem, group: DockviewGroupPanel | undefined, position: Position) {
  const existing = findItemTab(api, item)
  if (existing && group) {
    if (position === 'center') {
      if (existing.group !== group) existing.api.moveTo({ group })
      else existing.api.setActive()
    } else if (existing.group !== group || group.panels.length > 1) {
      existing.api.moveTo({ group, position })
    }
    return
  }
  existing?.api.close()
  const direction = positionToDirection(position)
  api.addPanel({
    ...itemPanel(api, item),
    position: group ? { referenceGroup: group, direction } : { direction },
  })
}

/** ⌘\ and ⌘⇧\: move the active tab into a new group beside its own, or open a New tab there when it's alone. */
export function splitActive(api: DockviewApi, side: 'right' | 'bottom') {
  const panel = api.activePanel
  if (!panel) return openNewTab(api)
  if (panel.group.panels.length > 1) {
    panel.api.moveTo({ group: panel.group, position: side })
    return
  }
  api.addPanel({ ...newTabPanel(), position: { referenceGroup: panel.group, direction: positionToDirection(side) } })
}

/** Tab groups as ⌘1–4 number them: column by column from the left, top to bottom within a column, as VS Code does. */
export function groupsInOrder(api: DockviewApi): DockviewGroupPanel[] {
  const box = (group: DockviewGroupPanel) => group.element.getBoundingClientRect()
  return [...api.groups].sort((a, b) => Math.round(box(a).left - box(b).left) || Math.round(box(a).top - box(b).top))
}

export function focusGroup(api: DockviewApi, index: number) {
  const group = groupsInOrder(api)[index]
  group?.activePanel?.api.setActive()
}

/**
 * ⌃PageDown and ⌃PageUp: the next (`step` 1) or previous (-1) tab in the window, wrapping at its ends.
 * Tabs go group by group, in ⌘1–4's order, and in strip order within a group.
 */
export function cycleTab(api: DockviewApi, step: 1 | -1) {
  const panel = api.activePanel
  if (!panel) return
  const panels = groupsInOrder(api).flatMap((group) => group.panels)
  const at = panels.indexOf(panel)
  panels[(at + step + panels.length) % panels.length]?.api.setActive()
}

/** ⌘W: closes the active tab, or the window when there's none. */
export function closeActive(api: DockviewApi) {
  const panel = api.activePanel
  if (panel) panel.api.close()
  else window.close()
}

/** Open tabs showing an item of `kind`, in the order they were opened. */
function panelsOfKind(api: DockviewApi, kind: OpenableItem['kind']): IDockviewPanel[] {
  return api.panels.filter((panel) => (panel.params as PanelParams | undefined)?.item?.kind === kind)
}

/** Open Terminal tabs, in the order they were opened. */
export function terminalTabs(api: DockviewApi): IDockviewPanel[] {
  return panelsOfKind(api, 'terminal')
}

/** ⌘⇧`: a new Terminal, as a tab in the current group; in a Repo when the Explorer's New Terminal picked one (Work Item 61). */
export function openNewTerminal(api: DockviewApi, cwd = '') {
  openItem(api, newTerminalItem(cwd))
}

/** Panel ids by when they were last active, most recent last; kept for each tab area by `trackActivation`. */
const activationOrder = new WeakMap<DockviewApi, string[]>()

/** Remembers which tabs were active most recently, for ⌘` (and later ⌘J). */
export function trackActivation(api: DockviewApi) {
  const order: string[] = []
  activationOrder.set(api, order)
  const remember = (id: string | undefined) => {
    if (!id) return
    const at = order.indexOf(id)
    if (at !== -1) order.splice(at, 1)
    order.push(id)
  }
  remember(api.activePanel?.id)
  return api.onDidActivePanelChange((event) => remember(event.panel?.id))
}

/** The ids of the tabs active so far, most recent last; a closed tab's may be among them. */
export function recentTabIds(api: DockviewApi): readonly string[] {
  return activationOrder.get(api) ?? []
}

/** Of `tabs`, the one active most recently, else the last opened. */
function lastActive(api: DockviewApi, tabs: IDockviewPanel[]): IDockviewPanel | undefined {
  const order = activationOrder.get(api) ?? []
  return [...order].reverse().flatMap((id) => tabs.filter((panel) => panel.id === id))[0] ?? tabs.at(-1)
}

/** The open tab active most recently of those `keep` accepts, if any has been active (#45: what a Chat message refers to). */
export function lastActiveTab(api: DockviewApi, keep: (panel: IDockviewPanel) => boolean): IDockviewPanel | undefined {
  const order = activationOrder.get(api) ?? []
  for (const id of [...order].reverse()) {
    const panel = api.getPanel(id)
    if (panel && keep(panel)) return panel
  }
  return undefined
}

/** ⌘`: goes to the Terminal used last, or opens one if none is open. */
export function goToLastTerminal(api: DockviewApi) {
  const last = lastActive(api, terminalTabs(api))
  if (last) last.api.setActive()
  else openNewTerminal(api)
}

/** Open Chat tabs, in the order they were opened. */
export function chatTabs(api: DockviewApi): IDockviewPanel[] {
  return panelsOfKind(api, 'chat')
}

/** ⌘⇧N: a new Chat, as a tab in the current group; in a Repo when the Explorer's New Chat picked one (Work Item 61). */
export function openNewChat(api: DockviewApi, cwd = '') {
  openItem(api, newChatItem(undefined, cwd))
}

/** Goes to the Chat tab holding a past Session, or opens one that resumes it in `cwd`, the folder it was started in (Work Item 62). */
export function openPastSession(api: DockviewApi, session: Pick<PastSession, 'id' | 'backend'>, cwd = '') {
  const open = chatTabs(api).find((panel) => {
    const item = (panel.params as PanelParams).item
    return item?.kind === 'chat' && item.sessionId === session.id
  })
  if (open) open.api.setActive()
  else openItem(api, newChatItem(session, cwd))
}

/** ⌘J: goes to the Chat used last, or opens one if none is open. */
export function goToLastChat(api: DockviewApi) {
  const last = lastActive(api, chatTabs(api))
  if (last) last.api.setActive()
  else openNewChat(api)
}

/** Open Board tabs, in the order they were opened. */
export function boardTabs(api: DockviewApi): IDockviewPanel[] {
  return panelsOfKind(api, 'board')
}

/** Where a Work Item tab goes (Work Item 189): a link it follows, or back or forward through the ones it showed. */
export type WorkItemStep = { link: string } | 'back' | 'forward'

/**
 * A Work Item tab goes to another Work Item, as a browser tab follows a link
 * (Work Item 189): the same tab shows it, and its history remembers the one it
 * left. A Work Item open in another tab is gone to there instead, since a
 * Work Item has one tab, and this tab's history stays as it is. Returns
 * whether it went anywhere.
 */
export function goToWorkItem(api: DockviewApi, panel: IDockviewPanel, step: WorkItemStep): boolean {
  const params = (panel.params ?? {}) as PanelParams
  const current = params.item
  if (current?.kind !== 'workItem') return false
  const history = params.workItemHistory ?? NO_HISTORY
  const next =
    step === 'back'
      ? wentBack(history, current.path)
      : step === 'forward'
        ? wentForward(history, current.path)
        : step.link === current.path
          ? null
          : { path: step.link, history: followed(history, current.path) }
  if (!next) return false
  const target = { kind: 'workItem', path: next.path } as const
  const elsewhere = findItemTab(api, target)
  if (elsewhere && elsewhere !== panel) {
    elsewhere.api.setActive()
    return true
  }
  // Going somewhere keeps a Preview tab, as an edit does: what it showed is in its history now.
  panel.api.updateParameters({
    item: target,
    workItemHistory: next.history,
    visit: (params.visit ?? 0) + 1,
    preview: undefined,
  } satisfies PanelParams)
  panel.api.setTitle(fileTitle(target))
  return true
}
