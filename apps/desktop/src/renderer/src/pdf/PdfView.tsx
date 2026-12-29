import type { IDockviewPanelProps } from 'dockview-react'
import { useEffect, useRef, useState } from 'react'
import { DeletedBar } from '../FileBars'
import type { PanelParams } from '../shell/items'
import { setTabDeleted } from '../shell/tabStatus'
import { touches, useWorkspaceChanges } from '../workspaceChanges'

/**
 * A PDF's tab (Work Item 90): Chromium's own viewer, in an iframe over the
 * file served at a `pm-file:` URL. Read-only: the viewer never writes the
 * file, and the app never saves it. An outside change reloads the viewer; a
 * deleted file keeps its tab with a bar, as a canvas does.
 */
type PdfState =
  | { status: 'loading' }
  | { status: 'showing'; url: string; version: number }
  | { status: 'missing' }
  | { status: 'error'; message: string }

const messageOf = (error: unknown) => (error instanceof Error ? error.message : String(error))

export function PdfView({ params, api }: IDockviewPanelProps<PanelParams>) {
  const path = params.item?.kind === 'pdf' ? params.item.path : undefined
  const [pdf, setPdf] = useState<PdfState>({ status: 'loading' })
  const reads = useRef(0)

  function read(path: string) {
    const id = ++reads.current
    window.desktop.workspace.fileUrl(path).then(
      (url) => {
        if (id !== reads.current) return
        if (url === null) setPdf({ status: 'missing' })
        // A new version reloads the iframe even when the URL is the same.
        else setPdf((current) => ({ status: 'showing', url, version: current.status === 'showing' ? current.version + 1 : 0 }))
      },
      (error: unknown) => id === reads.current && setPdf({ status: 'error', message: messageOf(error) }),
    )
  }

  useEffect(() => {
    if (!path) return
    setPdf({ status: 'loading' })
    read(path)
    return () => {
      reads.current++
    }
  }, [path])

  useWorkspaceChanges((paths) => {
    if (path && touches(paths, path)) read(path)
  })

  const deleted = pdf.status === 'missing'
  useEffect(() => {
    setTabDeleted(api.id, deleted)
  }, [api.id, deleted])
  useEffect(() => () => setTabDeleted(api.id, false), [api.id])

  if (!path || pdf.status === 'loading') return null
  if (pdf.status === 'error') {
    return (
      <p role="alert" className="text-muted-foreground p-4">
        Can't open {path}: {pdf.message}
      </p>
    )
  }
  if (pdf.status === 'missing') return <DeletedBar path={path} onClose={() => api.close()} />
  return (
    <iframe
      key={pdf.version}
      title={path}
      src={`${pdf.url}#v=${pdf.version}`}
      className="block h-full w-full border-0 bg-white"
      data-pdf-view={path}
    />
  )
}
