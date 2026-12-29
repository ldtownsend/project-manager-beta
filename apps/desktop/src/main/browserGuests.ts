import { shell, type BrowserWindow, type WebContents, type WebPreferences } from 'electron'
import { BROWSER_PARTITION } from '../shared/api'
import { isBrowsableUrl } from '../shared/browser'
import { showPageMenu } from './browserPageMenu'
import { passShortcutsThrough } from './browserShortcuts'
import { sendToWindow } from './windowEvents'

/**
 * The rules for a `<webview>` the page attaches (Work Item 29). The page is
 * trusted to show web pages, not to decide how they run: whatever attributes
 * it set, a guest runs sandboxed, isolated, without Node or a preload of the
 * tag's choosing, in the Browser Tabs' own session, and only on the web. The
 * one preload a guest runs is the session's own (`preload/browserPage`).
 */

/** What `will-attach-webview` hands over about the tag, as far as the rules read it. */
export interface GuestParams {
  src?: string
  partition?: string
  preload?: string
  [other: string]: unknown
}

export interface GuestVerdict {
  allow: boolean
  /** Why a guest was refused, for the log. */
  reason?: string
}

/**
 * Rewrites the guest's web preferences in place and says whether it may
 * attach at all. Refused: anything but a web URL, or another session.
 */
export function hardenGuest(webPreferences: WebPreferences, params: GuestParams): GuestVerdict {
  hardenPreferences(webPreferences)
  if (typeof params.src !== 'string' || !isBrowsableUrl(params.src)) {
    return { allow: false, reason: `a Browser Tab shows only web pages, not ${String(params.src)}` }
  }
  if (params.partition !== BROWSER_PARTITION) {
    return { allow: false, reason: `a Browser Tab's page lives in ${BROWSER_PARTITION}, not ${String(params.partition)}` }
  }
  return { allow: true }
}

/**
 * Sandboxed, isolated, no Node, no preload of its own, no `<webview>` of its own: how every page from a Browser Tab runs.
 * `nodeIntegrationInSubFrames` gives a frame no Node here (`nodeIntegration` is off and the page is sandboxed): it only
 * makes the session's preload run in a page's frames too, so they have Chrome's `window.chrome` as the page does (Work Item 249).
 */
function hardenPreferences(webPreferences: WebPreferences): WebPreferences {
  delete webPreferences.preload
  delete (webPreferences as { preloadURL?: string }).preloadURL
  webPreferences.nodeIntegration = false
  webPreferences.nodeIntegrationInWorker = false
  webPreferences.nodeIntegrationInSubFrames = true
  webPreferences.contextIsolation = true
  webPreferences.sandbox = true
  webPreferences.webSecurity = true
  webPreferences.allowRunningInsecureContent = false
  webPreferences.experimentalFeatures = false
  webPreferences.webviewTag = false
  webPreferences.enableBlinkFeatures = undefined
  return webPreferences
}

/**
 * Schemes that are neither the web nor another app's: the browser's own pages,
 * local files, script and inline content. A page may not open them, here or outside.
 */
const NEVER_SCHEMES = new Set(['file', 'javascript', 'data', 'blob', 'about', 'chrome', 'chrome-extension', 'devtools', 'view-source', 'filesystem', 'ws', 'wss', 'ftp'])

/** The URL's scheme, lower case, or null when it has none. */
function schemeOf(url: string): string | null {
  const match = /^([a-z][a-z0-9+.-]*):/i.exec(url)
  return match ? match[1]!.toLowerCase() : null
}

/** For a URL the web can't show: whether it is another app's (`mailto:`, `vscode:`) for the system to open. */
function isForAnotherApp(url: string): boolean {
  const scheme = schemeOf(url)
  return scheme !== null && !NEVER_SCHEMES.has(scheme) && !scheme.startsWith('pm-') && !isBrowsableUrl(url)
}

/** Where a page's own navigation goes: on in the page if it's the web, to the system if it's another app's, else nowhere. */
export type NavigationRoute = 'page' | 'external' | 'deny'

export function routeNavigation(url: string): NavigationRoute {
  if (isBrowsableUrl(url)) return 'page'
  return isForAnotherApp(url) ? 'external' : 'deny'
}

/**
 * Where a page's popup goes (Work Item 36). A link to a new tab, a plain
 * `window.open`, or a ⇧-clicked link (a `new-window` with no `features`)
 * becomes a new Browser Tab in the same Tab group. A sized or `popup`
 * `window.open` (a `new-window` with features) is how Microsoft and Google
 * sign-in talk back through `window.opener`, which a Tab would break, so it
 * opens as a child window instead. Another app's scheme goes to the system;
 * anything else is denied.
 */
export type PopupRoute = 'tab' | 'window' | 'external' | 'deny'

export function routePopup(url: string, disposition: Electron.HandlerDetails['disposition'], features: string): PopupRoute {
  const navigation = routeNavigation(url)
  if (navigation !== 'page') return navigation
  if (disposition === 'foreground-tab' || disposition === 'background-tab') return 'tab'
  if (disposition === 'new-window') return features.trim() === '' ? 'tab' : 'window'
  return 'deny'
}

export interface WireOptions {
  /** The Browser Tab's own guest, when `guest` is a popup window it opened: its tab-popups open beside that tab. */
  tabGuest?: WebContents
  /** Show popup windows without taking focus (the end-to-end tests run the app in the background). */
  inBackground?: boolean
  /** The app's shortcuts a Browser Tab's page passes on (Work Item 32), as the windows last said; read at each key. */
  appShortcuts?: () => readonly string[]
}

/**
 * Wires a guest as it attaches to a window (`did-attach-webview`), and each
 * popup window it opens: where its popups and navigations go, and (in a
 * Browser Tab, not a popup window) the app's shortcuts it passes on, and
 * the menu a right-click opens, with Inspect. The rules themselves stay pure
 * functions, unit tested without Electron.
 */
export function wireGuest(guest: WebContents, window: BrowserWindow, { tabGuest = guest, inBackground = false, appShortcuts = () => [] }: WireOptions = {}): void {
  // A popup window keeps its keys: ⌘W there is the popup's, not the Workspace's active tab.
  if (guest === tabGuest) passShortcutsThrough(guest, window, appShortcuts)
  guest.on('context-menu', (_event, params) => showPageMenu(guest, params, inBackground))
  guest.setWindowOpenHandler(({ url, disposition, features }) => {
    const route = routePopup(url, disposition, features)
    if (route === 'tab') {
      // The window's page opens it in the Browser Tab's own Tab group.
      sendToWindow(window, 'browser.popup', { guestId: tabGuest.id, url, background: disposition === 'background-tab' })
    } else if (route === 'external') {
      void shell.openExternal(url)
    } else if (route === 'window') {
      // A sign-in popup: a child of the Workspace window, in the same session, hardened like a guest, so `window.opener` works.
      return {
        action: 'allow',
        overrideBrowserWindowOptions: {
          parent: window,
          show: false,
          autoHideMenuBar: true,
          webPreferences: hardenPreferences({ partition: BROWSER_PARTITION }),
        },
      }
    }
    return { action: 'deny' }
  })
  guest.on('did-create-window', (popup) => {
    wireGuest(popup.webContents, window, { tabGuest, inBackground, appShortcuts })
    popup.once('ready-to-show', () => (inBackground ? popup.showInactive() : popup.show()))
  })
  guest.on('will-navigate', (navigation) => {
    const route = routeNavigation(navigation.url)
    if (route === 'page') return
    navigation.preventDefault()
    if (route === 'external') void shell.openExternal(navigation.url)
  })
}
