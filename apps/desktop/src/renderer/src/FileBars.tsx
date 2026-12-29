import type { ReactNode } from 'react'
import { spreadsheetFormat } from '../../shared/tree'
import { workItemRepoOf } from '../../shared/workItems'

// What a file's tab shows when the file itself goes wrong on disk: shared by notes, canvases and Spreadsheets.

/** A bar's button. */
export function BarButton({ onClick, className = '', children }: { onClick: () => void; className?: string; children: ReactNode }) {
  return (
    <button type="button" className={`hover:bg-accent rounded border px-2 ${className}`} onClick={onClick}>
      {children}
    </button>
  )
}

/**
 * Opens a Spreadsheet in the system's spreadsheet app (Work Item 75's escape
 * hatch): the same words wherever it shows, on a Spreadsheet's toolbar and its bars.
 */
export function OpenInSystemAppButton({ path, className }: { path: string; className?: string }) {
  return (
    <BarButton className={className} onClick={() => void window.desktop.workspace.openPath(path)}>
      Open in Excel
    </BarButton>
  )
}

/**
 * Shown when the file was deleted or renamed outside the app. Autosave has stopped; nothing recreates the file but Save again.
 * A deleted Work Item is no file, and can't be saved again.
 */
export function DeletedBar({ path, onSaveAgain, onClose }: { path: string; onSaveAgain?: () => void; onClose: () => void }) {
  const workItem = workItemRepoOf(path) !== null
  return (
    <div role="alert" className="bg-muted flex items-center gap-3 border-b px-4 py-1">
      <span>
        {workItem ? (
          <><strong>Deleted.</strong> This Work Item was deleted.</>
        ) : (
          <><strong>Deleted on disk.</strong> {path} was deleted or renamed outside the app.</>
        )}
      </span>
      <span className="ml-auto flex gap-2">
        {onSaveAgain && !workItem && <BarButton onClick={onSaveAgain}>Save again</BarButton>}
        <BarButton onClick={onClose}>Close</BarButton>
      </span>
    </div>
  )
}

/**
 * A file that can't be read as text (or as what its tab needs, such as a
 * valid Work Item or an Excalidraw scene): shown read-only and never written;
 * it reopens in its editor once it reads again.
 */
export function UnreadableFile({
  path,
  heading = `Can't read ${path}.`,
  error,
  raw,
}: {
  path: string
  heading?: string
  error: string
  raw: string
}) {
  return (
    <div className="flex h-full flex-col">
      <div role="alert" className="bg-destructive/10 flex items-center gap-3 px-4 py-1">
        <span>
          <strong>{heading}</strong> {error} It opens here read-only until it's fixed.
        </span>
        {/* A workbook is no use in VS Code: it goes to the system's spreadsheet app. */}
        {spreadsheetFormat(path) === 'xlsx' ? (
          <OpenInSystemAppButton path={path} className="ml-auto shrink-0" />
        ) : (
          <BarButton className="ml-auto shrink-0" onClick={() => void window.desktop.workspace.openInVSCode(path)}>
            Open in VS Code
          </BarButton>
        )}
      </div>
      <pre aria-label={`Raw text of ${path}`} className="min-h-0 flex-1 overflow-auto p-4 font-mono text-sm whitespace-pre-wrap">
        {raw}
      </pre>
    </div>
  )
}
