/**
 * The `window.chrome` object desktop Chrome gives every web page (Work Item 249):
 * `chrome.loadTimes()`, `chrome.csi()` and `chrome.app`. Chromium-in-Electron
 * leaves `window.chrome` empty, since those three live in Chrome's own code, and
 * Google's sign-in page refuses a browser that says it is Chrome but has none
 * of them ("This browser or app may not be secure").
 *
 * `installChromeObject` runs in a page's own JavaScript world, sent there as
 * source by the Browser Tabs' preload (`preload/browserPage.ts`). So it must
 * stand alone: no imports, and nothing from outside its own body.
 */
export function installChromeObject(): void {
  const page = globalThis as unknown as { chrome?: Record<string, unknown> }
  const chrome = page.chrome ?? (page.chrome = {})
  if ('loadTimes' in chrome) return

  // The page's Performance entries, typed here since this file is also checked without the DOM's types.
  type Entry = { startTime: number; type?: string; nextHopProtocol?: string; responseStart?: number; domContentLoadedEventEnd?: number; loadEventEnd?: number }
  const entries = (type: string) => (performance as unknown as { getEntriesByType(type: string): Entry[] }).getEntriesByType(type)
  const navigation = () => entries('navigation')[0]
  /** A time on the page's own clock (ms since it started) as seconds since 1970, or 0 for a moment not reached yet. */
  const seconds = (ms: number | undefined) => (ms ? (performance.timeOrigin + ms) / 1000 : 0)

  // Chrome's legacy page-load timings, read here from the standard Performance entries.
  chrome.loadTimes = function loadTimes() {
    const entry = navigation()
    const protocol = entry?.nextHopProtocol ?? ''
    const multiplexed = protocol === 'h2' || protocol === 'h3'
    const started = performance.timeOrigin / 1000
    return {
      requestTime: started,
      startLoadTime: started,
      commitLoadTime: seconds(entry?.responseStart) || started,
      finishDocumentLoadTime: seconds(entry?.domContentLoadedEventEnd),
      finishLoadTime: seconds(entry?.loadEventEnd),
      firstPaintTime: seconds(entries('paint')[0]?.startTime),
      firstPaintAfterLoadTime: 0,
      navigationType: entry?.type === 'reload' ? 'Reload' : entry?.type === 'back_forward' ? 'BackForward' : 'Other',
      wasFetchedViaSpdy: multiplexed,
      wasNpnNegotiated: multiplexed,
      npnNegotiatedProtocol: multiplexed ? protocol : 'unknown',
      wasAlternateProtocolAvailable: false,
      connectionInfo: protocol || 'unknown',
    }
  }

  chrome.csi = function csi() {
    const loaded = navigation()?.loadEventEnd
    return {
      startE: Math.round(performance.timeOrigin),
      onloadT: loaded ? Math.round(performance.timeOrigin + loaded) : 0,
      pageT: performance.now(),
      tran: 15,
    }
  }

  // The Chrome Apps API as a plain web page sees it: no app is installed.
  chrome.app = {
    isInstalled: false,
    getDetails: function getDetails() {
      return null
    },
    getIsInstalled: function getIsInstalled() {
      return false
    },
    installState: function installState(callback?: (state: string) => void) {
      if (typeof callback === 'function') callback('not_installed')
    },
    runningState: function runningState() {
      return 'cannot_run'
    },
    InstallState: { DISABLED: 'disabled', INSTALLED: 'installed', NOT_INSTALLED: 'not_installed' },
    RunningState: { CANNOT_RUN: 'cannot_run', READY_TO_RUN: 'ready_to_run', RUNNING: 'running' },
  }
}
