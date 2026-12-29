import { app, BrowserWindow, dialog, shell, type Session, type WebContents } from 'electron'
import { existsSync } from 'node:fs'
import { basename, join } from 'node:path'
import { requestedHints, withClientHints, type BrowserIdentity } from './browserIdentity'
import { sendToWindow } from './windowEvents'

/**
 * The Browser Tabs' one session (`persist:browser`): the user agent it sends,
 * where its downloads go, and what its pages may be granted.
 */

/**
 * Makes the Browser Tabs' session say it is desktop Chrome (Work Item 35), the
 * same way everywhere: the session's user agent (workers and the network), a
 * DevTools override on each page in it (`navigator.userAgent` and
 * `navigator.userAgentData`, and its frames' requests), and every request's
 * `Sec-CH-UA-*` headers, rewritten from the same metadata, with the
 * high-entropy hints an origin asked for in `Accept-CH` (which Electron
 * otherwise ignores) sent to it for the rest of the run. And `window.chrome`
 * holds what Chrome's does (Work Item 249): `pagePreload`, the built
 * `preload/browserPage`, fills it in before a page's own scripts run, on the
 * first page of a tab as on every later one.
 */
export function wireBrowserIdentity(browsing: Session, identity: BrowserIdentity, pagePreload: string): void {
  browsing.setUserAgent(identity.userAgent)
  browsing.registerPreloadScript({ type: 'frame', id: 'browser-page', filePath: pagePreload })

  const asked = new Map<string, Set<string>>()
  browsing.webRequest.onHeadersReceived((details, callback) => {
    if (details.resourceType === 'mainFrame' || details.resourceType === 'subFrame') {
      const header = Object.entries(details.responseHeaders ?? {}).filter(([name]) => /^(accept|critical)-ch$/i.test(name))
      const hints = requestedHints(header.flatMap(([, values]) => values).join(','))
      if (hints.size > 0) asked.set(originOf(details.url), new Set([...(asked.get(originOf(details.url)) ?? []), ...hints]))
    }
    callback({})
  })
  browsing.webRequest.onBeforeSendHeaders((details, callback) => {
    callback({ requestHeaders: withClientHints(details.requestHeaders, details.url, identity.metadata, asked.get(originOf(details.url)) ?? new Set()) })
  })

  const override = { userAgent: identity.userAgent, userAgentMetadata: identity.metadata }
  app.on('web-contents-created', (_event, contents) => {
    if (contents.session !== browsing) return
    try {
      contents.debugger.attach('1.3')
    } catch {
      return
    }
    void contents.debugger.sendCommand('Emulation.setUserAgentOverride', override).catch(() => undefined)
  })
}

/**
 * What a page in a Browser Tab may be granted (Work Item 36), and how the
 * user is asked about each: camera and microphone for calls, the clipboard
 * for web apps' copy and paste, and full screen for video. The user is asked
 * each time a site asks for one; every other permission (notifications,
 * location, devices…) has no entry, and is denied unasked.
 */
const ASKABLE_PERMISSIONS: Readonly<Record<string, string>> = {
  media: 'use your camera or microphone',
  'clipboard-read': 'read your clipboard',
  'clipboard-sanitized-write': 'copy to your clipboard',
  fullscreen: 'go full screen',
}

export function permissionRule(permission: string): 'ask' | 'deny' {
  return Object.hasOwn(ASKABLE_PERMISSIONS, permission) ? 'ask' : 'deny'
}

/**
 * Where a download from a Browser Tab is saved: in `folder`, under the last
 * part of the name the site gave (never a path out of the folder), numbered
 * `name (1).ext` rather than overwrite a file that `exists`.
 */
export function downloadPath(folder: string, suggested: string, exists: (path: string) => boolean): string {
  const last = suggested.split(/[\\/]/).pop()?.trim() ?? ''
  const name = last === '' || /^\.+$/.test(last) ? 'download' : last
  const dot = name.indexOf('.', 1)
  const [stem, extension] = dot === -1 ? [name, ''] : [name.slice(0, dot), name.slice(dot)]
  let candidate = join(folder, name)
  for (let n = 1; exists(candidate); n++) candidate = join(folder, `${stem} (${n})${extension}`)
  return candidate
}

/** The Workspace window a page belongs to: a `<webview>`'s embedder, or a popup window's parent. */
function workspaceWindowOf(contents: WebContents | null | undefined): BrowserWindow | null {
  if (!contents) return null
  const window = BrowserWindow.fromWebContents(contents.hostWebContents ?? contents)
  return window?.getParentWindow() ?? window
}

export interface SessionOptions {
  /** The folder downloads are saved to (`app.getPath('downloads')`), read at each download. */
  downloadsFolder: () => string
}

/**
 * Wires the Browser Tabs' session (Work Item 36): downloads are saved to the
 * Downloads folder and reported with a toast in the Workspace window, and
 * permission requests are denied, but for the allowlist the user is asked
 * about, once per site and permission while the app runs. Answers with how to
 * show a finished download in its folder: only those, never another path a
 * window names.
 */
export function wireBrowserSession(browsing: Session, { downloadsFolder }: SessionOptions): { showDownload: (path: string) => void } {
  const downloaded = new Set<string>()
  browsing.on('will-download', (_event, item, contents) => {
    const path = downloadPath(downloadsFolder(), item.getFilename(), existsSync)
    item.setSavePath(path)
    item.once('done', (_done, state) => {
      const ok = state === 'completed'
      if (ok) downloaded.add(path)
      const window = workspaceWindowOf(contents)
      if (window) sendToWindow(window, 'browser.downloaded', { fileName: basename(path), path, ok })
    })
  })

  const answers = new Map<string, boolean>()
  const key = (origin: string, permission: string) => `${origin} ${permission}`
  browsing.setPermissionRequestHandler((contents, permission, callback, details) => {
    if (permissionRule(permission) === 'deny') return callback(false)
    const origin = originOf(details.requestingUrl)
    const known = answers.get(key(origin, permission))
    if (known !== undefined) return callback(known)
    const window = workspaceWindowOf(contents)
    const options: Electron.MessageBoxOptions = {
      type: 'question',
      message: `${origin} wants to ${ASKABLE_PERMISSIONS[permission]}.`,
      buttons: ['Allow', 'Deny'],
      defaultId: 1,
      cancelId: 1,
    }
    void (window ? dialog.showMessageBox(window, options) : dialog.showMessageBox(options)).then(
      ({ response }) => {
        answers.set(key(origin, permission), response === 0)
        callback(response === 0)
      },
      () => callback(false),
    )
  })
  // What a page may check without asking: only what the user allowed it this run.
  browsing.setPermissionCheckHandler((_contents, permission, requestingOrigin) => answers.get(key(originOf(requestingOrigin), permission)) === true)

  return {
    showDownload: (path) => {
      if (downloaded.has(path)) shell.showItemInFolder(path)
    },
  }
}

function originOf(url: string): string {
  try {
    return new URL(url).origin
  } catch {
    return url
  }
}
