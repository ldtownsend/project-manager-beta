import { useEffect, useState } from 'react'
import type { SyncStatus } from '../../../shared/ado'
import { describeSyncFailure } from '../../../shared/syncFailure'
import { latestOnly } from '../workspaceChanges'

/** Sync status comes from the Workspace's SQLite cache. */
export function BoardSync() {
  const [repos, setRepos] = useState<SyncStatus[]>([])
  const [error, setError] = useState('')
  const sync = window.desktop.workItems.sync
  useEffect(() => {
    const refresh = latestOnly(async () => {
      try {
        setRepos(await sync.status())
      } catch (failure) {
        setError(String(failure))
      }
    })
    const stop = window.desktop.on('workItems.sync.changed', refresh)
    refresh()
    return stop
  }, [sync])

  function act(action: Promise<void>) {
    setError('')
    void action.catch(failure => setError(String(failure)))
  }

  if (!repos.length && !error) return null
  const running = repos.some(repo => repo.running)
  return (
    <>
      <button
        className="border-border hover:bg-accent ml-auto shrink-0 rounded border px-2 py-1 text-xs disabled:opacity-60"
        disabled={running}
        onClick={() => act(sync.syncNow())}
      >
        {running ? 'Syncing…' : 'Sync now'}
      </button>
      {(error || repos.some(r => r.pullError || r.failures.length)) && (
        <div role="status" aria-label="Work Item sync" className="max-h-28 w-full overflow-auto rounded bg-amber-50 px-2 py-1 text-xs text-amber-900">
          {error}
          {repos.map(({ repoKey, pullError, failures }) => (
            <div key={repoKey}>
              {pullError && <p>{repoKey || 'Home'} · {pullError}</p>}
              {/* Failed actions refresh this row through the sync event. */}
              {failures.map(({ uid, title, reason }) => {
                const { message, send } = describeSyncFailure(reason)
                return (
                  <div key={uid} className="flex items-center gap-3 py-1">
                    <span className="min-w-0 flex-1 break-words">{repoKey || 'Home'} · {title} — {message}</span>
                    <button className="shrink-0 underline" onClick={() => void sync.retry(uid).catch(() => {})}>{send}</button>
                    <button className="shrink-0 underline" onClick={() => void sync.revert(uid).catch(() => {})}>Revert to ADO</button>
                  </div>
                )
              })}
            </div>
          ))}
        </div>
      )}
    </>
  )
}
