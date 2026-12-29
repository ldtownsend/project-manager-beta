import { readAloud, useReadAloudState } from './readAloud'

const button = 'border-border hover:bg-background rounded border px-1.5'

/**
 * What Read aloud has to say in the title bar's right slot (Work Item 148),
 * where its player will be (Work Item 150): that it isn't set up, with the way
 * to Settings; why a read couldn't start or go on; or a passing note.
 */
export function ReadAloudNotice({ onOpenSettings }: { onOpenSettings: () => void }) {
  const { notice } = useReadAloudState()
  if (!notice) return null
  const dismiss = () => readAloud.notify(null)
  if (notice.kind === 'info') {
    return (
      <p role="status" data-read-aloud-notice="info" className="text-muted-foreground min-w-0 truncate text-xs" title={notice.text}>
        {notice.text}
      </p>
    )
  }
  const text = notice.kind === 'setup' ? 'Read aloud isn’t set up' : notice.text
  return (
    <div role="alert" data-read-aloud-notice={notice.kind} className="flex min-w-0 items-center gap-2 text-xs">
      <span className="min-w-0 truncate" title={text}>
        {text}
      </span>
      {notice.kind === 'setup' && (
        <button
          type="button"
          className={`${button} shrink-0`}
          onClick={() => {
            dismiss()
            onOpenSettings()
          }}
        >
          Open Settings
        </button>
      )}
      <button type="button" aria-label="Dismiss" className={`${button} shrink-0`} onClick={dismiss}>
        ×
      </button>
    </div>
  )
}
