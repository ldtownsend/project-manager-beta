import type { DockviewApi, IDockviewPanel } from 'dockview-react'
import { useEffect, useState } from 'react'
import type { PanelParams } from './items'
import { chatTabs, terminalTabs } from './tabs'

/** An open Claude Session, as the Explorer lists it: a Terminal or Chat tab. */
export interface ClaudeSession {
  /** The dockview panel holding it. */
  panelId: string
  title: string
  kind: 'terminal' | 'chat'
  /** The folder it runs in, Workspace-relative: `''` for the Workspace root (Work Item 61). */
  cwd: string
}

function cwdOf(panel: IDockviewPanel): string {
  const item = (panel.params as PanelParams | undefined)?.item
  return (item?.kind === 'terminal' || item?.kind === 'chat' ? item.cwd : undefined) ?? ''
}

function sessionsOf(api: DockviewApi): ClaudeSession[] {
  return [
    ...terminalTabs(api).map((panel) => ({ panelId: panel.id, title: panel.title ?? '', kind: 'terminal' as const, cwd: cwdOf(panel) })),
    ...chatTabs(api).map((panel) => ({ panelId: panel.id, title: panel.title ?? '', kind: 'chat' as const, cwd: cwdOf(panel) })),
  ]
}

/** The open Claude Sessions in the tab area, kept current as tabs open and close. */
export function useClaudeSessions(api: DockviewApi | null): ClaudeSession[] {
  const [sessions, setSessions] = useState<ClaudeSession[]>([])

  useEffect(() => {
    if (!api) return
    // A Chat takes its first message as its title, so follow each tab's title too.
    let titleWatches: { dispose(): void }[] = []
    const update = () => {
      titleWatches.forEach((watch) => watch.dispose())
      const current = sessionsOf(api)
      titleWatches = current.flatMap((session) => api.getPanel(session.panelId)?.api.onDidTitleChange(update) ?? [])
      setSessions(current)
    }
    update()
    const subscriptions = [api.onDidAddPanel(update), api.onDidRemovePanel(update), api.onDidLayoutFromJSON(update)]
    return () => [...subscriptions, ...titleWatches].forEach((subscription) => subscription.dispose())
  }, [api])

  return sessions
}

/** Brings a Claude Session's tab to the front. */
export function showSession(api: DockviewApi, session: ClaudeSession) {
  api.getPanel(session.panelId)?.api.setActive()
}
