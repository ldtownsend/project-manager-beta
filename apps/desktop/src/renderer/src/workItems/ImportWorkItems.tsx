import { useEffect, useState } from 'react'
import { WORKSPACE_SETTINGS_FILE } from '../../../shared/api'
import { useWorkspaceChanges, latestOnly } from '../workspaceChanges'
import { messageOf } from '../tabFile'
import { useOwnWorkItemChanges } from './useWorkItems'

/** Offer each Local Repo once. The decision is private to this machine. */
export function ImportWorkItems({ home }: { home: string }) {
  const [offers, setOffers] = useState<{repo: string; count: number}[]>([])
  const [error, setError] = useState('')
  const [refresh] = useState(() => latestOnly(async () => {
    try {
      setOffers(await window.desktop.workItems.importOffers())
      setError('')
    } catch (e) {
      setError(messageOf(e))
    }
  }))
  useEffect(() => { refresh() }, [refresh])
  useWorkspaceChanges(paths => { if (paths.includes(WORKSPACE_SETTINGS_FILE)) refresh() })
  // A Work Item made or imported here (in this window or another) ends the offer for its Repo.
  useOwnWorkItemChanges(refresh)
  const offer = offers[0]
  if (error) return <div role="alert" className="bg-amber-50 text-amber-900 px-2 text-sm">{error}</div>
  if (!offer) return null
  const decide = (yes: boolean) => void window.desktop.workItems.decideImport(offer.repo, yes).then(refresh, e => setError(messageOf(e)))
  return (
    <div role="status" aria-label="Import Work Items" className="flex items-center gap-3 px-2 text-xs [-webkit-app-region:no-drag]">
      Copy {offer.count} Work Item{offer.count === 1 ? '' : 's'} from {offer.repo || home} into Local storage? Files stay unchanged.
      <button className="underline" onClick={() => decide(true)}>Import</button>
      <button className="underline" onClick={() => decide(false)}>Don’t import</button>
    </div>
  )
}
