import { useWindowCommands } from '@pm/editor-ui/commands/react'
import type { IDockviewPanelProps } from 'dockview-react'
import type { WebviewTag } from 'electron'
import { ArrowLeft, ArrowRight, RotateCw, X } from 'lucide-react'
import { useEffect, useRef, useState, type ReactNode } from 'react'
import { BROWSER_PARTITION } from '../../../shared/api'
import { addressFor, browserTitle } from '../../../shared/browser'
import { useOnScreenView } from '../onScreen'
import type { PanelParams } from '../shell/items'
import { setTabFavicon } from '../shell/tabStatus'
import { BrowserFindBar } from './BrowserFindBar'
import { useBrowserPopups } from './popups'
import { FOCUS_URL_BAR } from './shortcuts'

/**
 * A Browser Tab (Work Item 29): a web page in Electron's `<webview>`, a
 * sandboxed guest in the Browser Tabs' own session, whose terms the main
 * process sets when it attaches. The tab is titled after the page and shows
 * its favicon; the URL saved with the layout follows the page, so a relaunch
 * brings it back where it was.
 *
 * Above the page (Work Item 30): back, forward, reload (stop while the page
 * loads, with a loading bar under the toolbar), and the URL bar, which opens
 * an address or searches anything else (`addressFor`). ⌘L focuses the bar.
 * ⌘F opens a find bar over the page (Work Item 33, `BrowserFindBar`).
 */
export function BrowserView({ params, api, containerApi }: IDockviewPanelProps<PanelParams>) {
  const item = params.item?.kind === 'browser' ? params.item : undefined
  // The page the <webview> was given: set once, then it navigates on its own or by `loadURL`.
  // Never changed after: a new `src` would load the page the guest is already on a second time.
  const [startUrl, setStartUrl] = useState(item?.url ?? '')
  const [current, setCurrent] = useState(item?.url ?? '')
  const [typed, setTyped] = useState(item?.url ?? '')
  const [failure, setFailure] = useState<string | null>(null)
  const [history, setHistory] = useState({ back: false, forward: false })
  const [loading, setLoading] = useState(false)
  // ⌘F opens the find bar, and each ⌘F after brings the focus back to it; it stays until closed.
  const [finding, setFinding] = useState(false)
  const [findRequests, setFindRequests] = useState(0)
  const webview = useRef<WebviewTag>(null)
  const field = useRef<HTMLInputElement>(null)
  const itemRef = useRef(item)
  itemRef.current = item
  useBrowserPopups(api, containerApi, webview)
  // The page a Chat message's Context chip names (Work Item 39); main reads its text from the guest.
  useOnScreenView(api.id, {
    flush: async () => {},
    browserPage: () => (current ? { url: current, title: api.title ?? current, ...guestOf(webview.current) } : null),
  })

  /** The page moved: the tab's saved URL follows it. */
  function arrivedAt(url: string) {
    setCurrent(url)
    setTyped(url)
    setFailure(null)
    const saved = itemRef.current
    if (saved && saved.url !== url) api.updateParameters({ item: { ...saved, url } } satisfies PanelParams)
  }

  useEffect(() => {
    const view = webview.current
    if (!view) return
    const onTitle = (event: Electron.PageTitleUpdatedEvent) => api.setTitle(event.title)
    /** Back and forward follow the page's history, which only the guest knows. */
    const readHistory = () => {
      try {
        setHistory({ back: view.canGoBack(), forward: view.canGoForward() })
      } catch {
        // Not attached yet: there is no history to read.
      }
    }
    const onFavicon = (event: Electron.PageFaviconUpdatedEvent) => setTabFavicon(api.id, event.favicons[0] ?? null)
    const onNavigate = (event: Electron.DidNavigateEvent | Electron.DidNavigateInPageEvent) => {
      if ('isMainFrame' in event && !event.isMainFrame) return
      // A new document: titled after its host until it names itself, so a page with no title isn't left with the last one's.
      if (!('isMainFrame' in event)) api.setTitle(browserTitle(event.url))
      arrivedAt(event.url)
      readHistory()
    }
    const onFail = (event: Electron.DidFailLoadEvent) => {
      // -3 is a load the page itself cut short (a redirect, a new navigation): nothing went wrong.
      if (event.isMainFrame && event.errorCode !== -3) setFailure(`${event.errorDescription} (${event.validatedURL})`)
    }
    const onStart = () => {
      setFailure(null)
      setLoading(true)
    }
    const onStop = () => {
      setLoading(false)
      readHistory()
    }
    view.addEventListener('page-title-updated', onTitle)
    view.addEventListener('page-favicon-updated', onFavicon)
    view.addEventListener('did-navigate', onNavigate)
    view.addEventListener('did-navigate-in-page', onNavigate)
    view.addEventListener('did-fail-load', onFail)
    view.addEventListener('did-start-loading', onStart)
    view.addEventListener('did-stop-loading', onStop)
    return () => {
      view.removeEventListener('page-title-updated', onTitle)
      view.removeEventListener('page-favicon-updated', onFavicon)
      view.removeEventListener('did-navigate', onNavigate)
      view.removeEventListener('did-navigate-in-page', onNavigate)
      view.removeEventListener('did-fail-load', onFail)
      view.removeEventListener('did-start-loading', onStart)
      view.removeEventListener('did-stop-loading', onStop)
    }
    // The <webview> exists only once there is a page to show.
  }, [api, startUrl !== ''])

  useEffect(() => () => setTabFavicon(api.id, null), [api.id])

  // Focus follows the tab: the page when there is one, the URL field when not.
  // A frame later, since the tab this one replaces (a New tab page) is still closing.
  useEffect(() => {
    let frame = 0
    const focus = () => {
      cancelAnimationFrame(frame)
      frame = requestAnimationFrame(() => (webview.current ?? field.current)?.focus())
    }
    const activation = api.onDidActiveChange((event) => {
      if (event.isActive) focus()
    })
    if (api.isActive) focus()
    return () => {
      cancelAnimationFrame(frame)
      activation.dispose()
    }
  }, [api, current])

  // ⌘L (Ctrl+L off macOS) puts the cursor in the URL bar, its text selected. Not
  // in the app's command list: there Ctrl+L would also be taken from a Terminal.
  // ⌘F from the page arrives here through the shortcut pass-through (Work Item 32).
  useWindowCommands(
    [
      { shortcut: FOCUS_URL_BAR, enabled: () => api.isActive, run: focusUrlBar },
      {
        command: 'app.find',
        enabled: () => api.isActive && webview.current !== null,
        run: () => {
          setFinding(true)
          setFindRequests((requests) => requests + 1)
        },
      },
    ],
    { scope: 'editor' },
  )

  function focusUrlBar() {
    field.current?.focus()
    field.current?.select()
  }

  function go() {
    const url = addressFor(typed)
    if (!url) return
    const view = webview.current
    if (view) {
      void view.loadURL(url).catch(() => {})
    } else {
      // The first page: the <webview> mounts with it as its src.
      api.setTitle(browserTitle(url))
      setStartUrl(url)
      arrivedAt(url)
    }
  }

  return (
    <div className="flex h-full flex-col">
      <form
        className="relative flex items-center gap-1 border-b px-2 py-1"
        onSubmit={(event) => {
          event.preventDefault()
          go()
        }}
      >
        <ToolbarButton label="Back" title="Back" disabled={!history.back} onClick={() => webview.current?.goBack()}>
          <ArrowLeft size={16} />
        </ToolbarButton>
        <ToolbarButton label="Forward" title="Forward" disabled={!history.forward} onClick={() => webview.current?.goForward()}>
          <ArrowRight size={16} />
        </ToolbarButton>
        {loading ? (
          <ToolbarButton label="Stop" title="Stop loading" onClick={() => webview.current?.stop()}>
            <X size={16} />
          </ToolbarButton>
        ) : (
          <ToolbarButton label="Reload" title="Reload this page" disabled={!startUrl} onClick={() => webview.current?.reload()}>
            <RotateCw size={16} />
          </ToolbarButton>
        )}
        <input
          ref={field}
          type="text"
          aria-label="Web address"
          placeholder="Search or enter a web address"
          autoComplete="off"
          spellCheck={false}
          className="bg-muted focus:border-ring h-7 flex-1 rounded border border-transparent px-2 text-sm outline-none"
          value={typed}
          onChange={(event) => setTyped(event.target.value)}
          onFocus={(event) => event.target.select()}
          onKeyDown={(event) => {
            if (event.key === 'Escape') {
              setTyped(current)
              webview.current?.focus()
            }
          }}
        />
        {loading && (
          <div role="progressbar" aria-label="Loading page" className="bg-primary/20 absolute inset-x-0 -bottom-px h-0.5 overflow-hidden">
            <div className="bg-primary h-full w-1/3 animate-pulse" />
          </div>
        )}
      </form>
      {finding && webview.current && (
        <BrowserFindBar
          view={webview.current}
          focusKey={findRequests}
          onClose={() => {
            setFinding(false)
            webview.current?.focus()
          }}
        />
      )}
      {failure && (
        <p role="alert" className="bg-destructive/10 text-destructive px-4 py-1 text-sm">
          Couldn't load the page: {failure}
        </p>
      )}
      <div className="relative min-h-0 flex-1">
        {startUrl ? (
          // `allowpopups` lets the page's popups reach main, which routes them (Work Item 36). React drops
          // `true` on an attribute it doesn't know, though Electron's types ask for a boolean: so the string.
          <webview ref={webview} src={startUrl} partition={BROWSER_PARTITION} allowpopups={'true' as unknown as boolean} className="absolute inset-0 h-full w-full" data-browser-page />
        ) : (
          <p className="text-muted-foreground p-4 text-sm">Enter a web address above to open a page here.</p>
        )}
      </div>
    </div>
  )
}

/** The `<webview>`'s guest, by webContents id, once it is attached. */
function guestOf(view: WebviewTag | null): { guestId?: number } {
  try {
    return view ? { guestId: view.getWebContentsId() } : {}
  } catch {
    // Not attached yet: no page to read.
    return {}
  }
}

function ToolbarButton({ label, title, disabled, onClick, children }: { label: string; title: string; disabled?: boolean; onClick: () => void; children: ReactNode }) {
  return (
    <button
      type="button"
      aria-label={label}
      title={title}
      disabled={disabled}
      className="hover:bg-accent flex size-7 shrink-0 items-center justify-center rounded disabled:opacity-40 disabled:hover:bg-transparent"
      onClick={onClick}
    >
      {children}
    </button>
  )
}
