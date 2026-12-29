import { getCommandBindingIn } from '@pm/editor-ui/commands'
import { useCommandBindings, useWindowCommands } from '@pm/editor-ui/commands/react'
import { formatShortcut } from '@pm/editor-ui/shortcut'
import { useEffect, useState } from 'react'
import type { OpenResult, RecentWorkspace, WorkspaceInfo } from '../../shared/api'
import { DEFAULT_SETTINGS_SECTION, type SettingsSectionId } from './settings/sections'
import { SettingsEditor } from './settings/SettingsTab'
import { useApplyCommandBindings } from './settings/useApplyCommandBindings'

/**
 * The window with no Workspace open yet. Besides opening one, it reaches the
 * app's per-machine settings (Work Item 160): a gear at the top right, or ⌘,,
 * shows the Settings editor in place of the Welcome content, without the
 * Workspace group, and Back returns. Per-machine settings sync with any open
 * Workspace window through `settings.changed` and `connections.changed`.
 */
export function Welcome({ onOpened }: { onOpened: (workspace: WorkspaceInfo) => void }) {
  const [recent, setRecent] = useState<RecentWorkspace[]>([])
  const [message, setMessage] = useState<string | null>(null)
  /** Whether Settings shows in place of the Welcome content, and the section it shows (kept across Back, so ⌘, returns to it). */
  const [settingsShown, setSettingsShown] = useState(false)
  const [section, setSection] = useState<SettingsSectionId>(DEFAULT_SETTINGS_SECTION)
  const settings = settingsShown ? section : null
  const setSettings = (next: SettingsSectionId | null) => {
    setSettingsShown(next !== null)
    if (next !== null) setSection(next)
  }
  useApplyCommandBindings()
  useWindowCommands([{ command: 'app.settings', run: () => setSettingsShown(true) }], { scope: 'app' })
  const bindings = useCommandBindings()
  const settingsBinding = getCommandBindingIn('app.settings', bindings)

  useEffect(() => {
    void window.desktop.app.recentWorkspaces().then(setRecent)
  }, [])

  async function openAndReport(result: Promise<OpenResult>) {
    const outcome = await result
    setMessage(null)
    if (outcome.status === 'opened') onOpened(outcome.workspace)
    else if (outcome.status === 'notFound') setMessage(`Can't find ${outcome.path}. It may have been moved or deleted.`)
  }

  return (
    <div className="grid h-full grid-rows-[auto_1fr]">
      <header aria-label="Title bar" className="border-border bg-muted flex items-center justify-between border-b px-3 py-1 text-xs">
        <div>
          {settings !== null && (
            <button type="button" className="text-muted-foreground hover:text-foreground flex items-center gap-1 rounded-md px-1 py-0.5" onClick={() => setSettings(null)}>
              <span aria-hidden>‹</span> Back
            </button>
          )}
        </div>
        <button
          type="button"
          aria-label="Settings"
          aria-pressed={settings !== null}
          title={settingsBinding ? `Settings (${formatShortcut(settingsBinding)})` : 'Settings'}
          className={`hover:text-foreground hover:bg-background flex size-6 items-center justify-center rounded-md ${settings !== null ? 'text-foreground bg-background' : 'text-muted-foreground'}`}
          onClick={() => setSettingsShown(true)}
        >
          <svg aria-hidden viewBox="0 0 24 24" className="size-4" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round">
            <circle cx="12" cy="12" r="3" />
            <path d="M12 3v3M12 18v3M3 12h3M18 12h3M5.6 5.6l2.1 2.1M16.3 16.3l2.1 2.1M5.6 18.4l2.1-2.1M16.3 7.7l2.1-2.1" />
          </svg>
        </button>
      </header>
      {settings !== null ? (
        <div className="min-h-0">
          <SettingsEditor section={settings} onShowSection={setSettings} workspaceGroup={false} />
        </div>
      ) : (
        <WelcomeContent recent={recent} message={message} openAndReport={openAndReport} />
      )}
    </div>
  )
}

/** Open Folder and the recent Workspaces. */
function WelcomeContent({
  recent,
  message,
  openAndReport,
}: {
  recent: RecentWorkspace[]
  message: string | null
  openAndReport: (result: Promise<OpenResult>) => Promise<void>
}) {
  return (
    <main className="flex h-full items-center justify-center">
      <div className="w-[28rem] space-y-6">
        <div>
          <h1 className="text-xl font-semibold">Project Manager</h1>
          <p className="text-muted-foreground mt-1">Open a folder as a Workspace. Opening it writes nothing into it.</p>
        </div>
        <button
          type="button"
          className="bg-primary text-primary-foreground rounded-md px-3 py-1.5 font-medium hover:opacity-90"
          onClick={() => void openAndReport(window.desktop.app.openFolder())}
        >
          Open Folder…
        </button>
        {message && (
          <p role="alert" className="text-muted-foreground">
            {message}
          </p>
        )}
        {recent.length > 0 && (
          <section aria-labelledby="recent-heading">
            <h2 id="recent-heading" className="text-muted-foreground mb-2 text-xs font-semibold tracking-wide uppercase">
              Recent
            </h2>
            <ul className="space-y-0.5">
              {recent.map((workspace) => (
                <li key={workspace.path}>
                  <button
                    type="button"
                    className="hover:bg-muted flex w-full flex-col rounded-md px-2 py-1 text-left"
                    onClick={() => void openAndReport(window.desktop.app.openWorkspace(workspace.path))}
                  >
                    <span className="font-medium">{workspace.name}</span>
                    <span className="text-muted-foreground truncate text-xs">{workspace.path}</span>
                  </button>
                </li>
              ))}
            </ul>
          </section>
        )}
      </div>
    </main>
  )
}
