import { session, webContents } from 'electron'
import { BROWSER_PARTITION } from '../shared/api'

/**
 * The isolated world the page's text is read in, apart from the page's own
 * scripts, so a page can't see or tamper with the reading. Electron leaves
 * the choice to us, but for 0 (the page's own world) and 999 (its
 * context-isolation world); 1039 is 1000 + this Work Item's number, only so
 * it is easy to trace back here.
 */
const PAGE_TEXT_WORLD = 1039

/**
 * Reads the page's main text, as it shows: its `main` (or `[role=main]`, or
 * `article`) when it has one, else the whole body, cut at `maxChars` so a
 * huge page isn't copied whole.
 */
const pageTextScript = (maxChars: number) => `(() => {
  const root = document.querySelector('main, [role="main"], article') || document.body
  return root ? root.innerText.slice(0, ${Math.max(0, Math.floor(maxChars))}) : ''
})()`

/**
 * The main text of the page in a Browser Tab (Work Item 39), by its guest's
 * webContents id, for a Chat message's Context chip: Claude can't read the
 * page itself. Only a Browser Tab's guest is read, never the app's own pages
 * or a sign-in popup; at most `maxChars` of it; null when there is no such
 * guest, or the page doesn't answer within `timeoutMs` (a page stuck in a
 * loop must not hold the message).
 */
export async function readPageText(guestId: number, { maxChars, timeoutMs = 3000 }: { maxChars: number; timeoutMs?: number }): Promise<string | null> {
  const guest = webContents.fromId(guestId)
  if (!guest || guest.isDestroyed() || guest.getType() !== 'webview' || guest.session !== session.fromPartition(BROWSER_PARTITION)) return null
  let timer: NodeJS.Timeout | undefined
  const timeout = new Promise<null>((resolve) => (timer = setTimeout(() => resolve(null), timeoutMs)))
  const read = guest.executeJavaScriptInIsolatedWorld(PAGE_TEXT_WORLD, [{ code: pageTextScript(maxChars) }]).then(
    (text: unknown) => (typeof text === 'string' ? text : null),
    () => null,
  )
  return Promise.race([read, timeout]).finally(() => clearTimeout(timer))
}
