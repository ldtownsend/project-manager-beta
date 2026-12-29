import { useEffect, useState } from 'react'
import { WORKSPACE_SETTINGS_FILE } from '../../../shared/api'
import { latestOnly, useWorkspaceChanges } from '../workspaceChanges'

/**
 * Says when the Repos checked in Settings have changed since the Chat's Session
 * started (Work Item 137): the Session keeps the reach it started with until
 * it's restarted, and Restart carries the conversation on with the new one.
 * Asked again whenever `.project-manager.json` changes and after each turn.
 */
export function ReachNotice({ chatId, running }: { chatId: string; running: boolean }) {
  const [needed, setNeeded] = useState(false)
  const [check] = useState(() =>
    latestOnly(async () => {
      setNeeded(await window.desktop.chat.needsRestart(chatId).catch(() => false))
    }),
  )
  useWorkspaceChanges((paths) => {
    if (paths.includes(WORKSPACE_SETTINGS_FILE)) check()
  })
  useEffect(() => {
    if (!running) check()
  }, [running, check])

  if (!needed) return null
  return (
    <p role="status" aria-label="Restart needed" className="border-border bg-muted text-foreground flex items-center gap-2 border-b px-4 py-1 text-xs">
      <span>The checked Repos have changed since this Chat started, so Claude still reaches the Repos it started with.</span>
      <button
        type="button"
        disabled={running}
        className="hover:bg-background ml-auto shrink-0 rounded border px-2 py-0.5 disabled:opacity-50"
        onClick={() => {
          void window.desktop.chat.restart(chatId).then(() => setNeeded(false))
        }}
      >
        Restart
      </button>
    </p>
  )
}
