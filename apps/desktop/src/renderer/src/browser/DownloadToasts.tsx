import { useEffect, useState } from 'react'
import type { ApiEvents } from '../../../shared/api'

type Download = ApiEvents['browser.downloaded'] & { key: number }

/** How long a download's toast stays before it goes by itself. */
const SHOWN_MS = 8000

/**
 * Toasts for the window's Browser Tab downloads (Work Item 36): each says the
 * file landed in Downloads, or that it failed, and goes after a few seconds or
 * when dismissed. A finished one can be shown in its folder.
 */
export function DownloadToasts() {
  const [downloads, setDownloads] = useState<Download[]>([])

  useEffect(() => {
    let next = 0
    const timers = new Set<ReturnType<typeof setTimeout>>()
    const stop = window.desktop.on('browser.downloaded', (download) => {
      const key = next++
      setDownloads((all) => [...all, { ...download, key }])
      const timer = setTimeout(() => {
        timers.delete(timer)
        setDownloads((all) => all.filter((one) => one.key !== key))
      }, SHOWN_MS)
      timers.add(timer)
    })
    return () => {
      stop()
      for (const timer of timers) clearTimeout(timer)
    }
  }, [])

  if (downloads.length === 0) return null
  return (
    <div className="fixed right-4 bottom-10 z-50 flex flex-col gap-2" aria-label="Downloads">
      {downloads.map((download) => (
        <div key={download.key} role="status" data-download-toast className="bg-background flex items-center gap-3 rounded border px-3 py-2 text-sm shadow-lg">
          <span>{download.ok ? `Downloaded ${download.fileName} to Downloads` : `Couldn't download ${download.fileName}`}</span>
          {download.ok && (
            <button type="button" className="text-primary hover:underline" onClick={() => void window.desktop.app.showDownload(download.path)}>
              Show in folder
            </button>
          )}
          <button
            type="button"
            aria-label="Dismiss"
            className="text-muted-foreground hover:text-foreground"
            onClick={() => setDownloads((all) => all.filter((one) => one.key !== download.key))}
          >
            ×
          </button>
        </div>
      ))}
    </div>
  )
}
