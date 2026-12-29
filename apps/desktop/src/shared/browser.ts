// What a Browser Tab (Work Item 29) accepts and shows: shared by the renderer's
// URL field and the main process's guards, so both say yes to the same URLs.

/** Text that starts with a URL scheme (`https:`, `mailto:`, `file:`). */
const SCHEME = /^[a-z][a-z0-9+.-]*:/i

/** True for a URL a Browser Tab may show: the web, nothing else (no `file:`, `javascript:`, `pm-file:`). */
export function isBrowsableUrl(url: string): boolean {
  return /^https?:\/\/[^\s/?#]+/i.test(url)
}

/**
 * The URL to load for what was typed: trimmed, given `https://` when it has
 * no scheme, and null when it isn't a web URL. `addressFor` decides when
 * typed text is a search instead.
 */
export function toBrowsableUrl(typed: string): string | null {
  const text = typed.trim()
  if (text === '') return null
  const withScheme = SCHEME.test(text) ? text : `https://${text}`
  if (!isBrowsableUrl(withScheme)) return null
  try {
    return new URL(withScheme).href
  } catch {
    return null
  }
}

/** The search a Browser Tab's URL bar runs when what was typed isn't an address. */
export const DUCKDUCKGO = 'https://duckduckgo.com/?q='

const LOCAL_HOST = /^(localhost|\d{1,3}(\.\d{1,3}){3})(:\d+)?$/i
const WEB_HOST = /^([a-z0-9-]+\.)+([a-z]{2,}|xn--[a-z0-9-]+)(:\d+)?$/i

/**
 * The web address in what was typed, or null when it isn't one: a web URL as
 * given; a host with no scheme (`example.com/docs`, `localhost:3000`) over
 * https, or http for a local server. Text with a space, a bare word and
 * another scheme (`file:`, `javascript:`) are not addresses. ⌘P offers "Open
 * in Browser Tab" (Work Item 31) only when this finds one.
 */
export function webAddressIn(typed: string): string | null {
  const text = typed.trim()
  if (text === '' || /\s/.test(text)) return null
  const host = text.split(/[/?#]/, 1)[0] ?? ''
  if (LOCAL_HOST.test(host)) return toBrowsableUrl(`http://${text}`)
  if (WEB_HOST.test(host)) return toBrowsableUrl(`https://${text}`)
  if (SCHEME.test(text)) return toBrowsableUrl(text)
  return null
}

/**
 * Where the URL bar goes for what was typed (Work Item 30): the web address
 * in it (`webAddressIn`); anything else without a scheme is a search on
 * `searchUrl`, the query appended. Another scheme (`file:`, `javascript:`)
 * and blank text give null: nothing to load.
 */
export function addressFor(typed: string, searchUrl: string = DUCKDUCKGO): string | null {
  const text = typed.trim()
  if (text === '') return null
  const address = webAddressIn(text)
  if (address) return address
  if (!/\s/.test(text) && SCHEME.test(text)) return null
  return searchUrl + encodeURIComponent(text)
}

/** A Browser Tab's title before its page has one: the host, or `Browser` with no page. */
export function browserTitle(url: string): string {
  if (!isBrowsableUrl(url)) return 'Browser'
  try {
    return new URL(url).host
  } catch {
    return 'Browser'
  }
}
