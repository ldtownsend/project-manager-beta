import { BarButton } from './FileBars'

/**
 * Shown when a file with unsaved edits changed on disk in a way the app can't
 * merge: overlapping text in a note or Work Item, or any change to a canvas
 * (#32, #40). Whoever shows it pauses autosave until the user picks a side.
 */
export function ChangedOnDiskBanner({
  path,
  onReload,
  onKeepMine,
  cantKeep,
}: {
  path: string
  /** Throw away the unsaved edits and show the file as it is on disk. */
  onReload: () => void
  /** Save the unsaved edits over the file on disk. */
  onKeepMine: () => void
  /** Why the edits can't be saved over the file as it is on disk now, if they can't: then only Reload is offered. */
  cantKeep?: string
}) {
  return (
    <div role="alert" className="bg-muted flex items-center gap-3 border-b px-4 py-1">
      <span>
        <strong>Changed on disk.</strong> {path} changed outside the app while you had unsaved edits.{' '}
        {cantKeep ? `It ${cantKeep}, so your edits can't be saved over it.` : 'Autosave is paused until you choose.'}
      </span>
      <span className="ml-auto flex shrink-0 gap-2">
        <BarButton onClick={onReload}>Reload from disk</BarButton>
        {!cantKeep && <BarButton onClick={onKeepMine}>Keep my edits</BarButton>}
      </span>
    </div>
  )
}
