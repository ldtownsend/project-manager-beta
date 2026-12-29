/**
 * Who the Browser Tabs say they are (Work Item 35): one description of desktop
 * Chrome, from which both the `User-Agent` string and the User-Agent Client
 * Hints are made, so the `Sec-CH-UA-*` headers, `navigator.userAgent` and
 * `navigator.userAgentData` all agree. Chromium-in-Electron gives itself away
 * in the hints (no "Google Chrome" brand, no hints on a `<webview>`'s first
 * navigation, `Accept-CH` ignored) even once the string is cleaned, and Google
 * refuses sign-in from a browser it takes to be embedded.
 */

export interface Brand {
  brand: string
  version: string
}

/** The UA-CH metadata, in the shape of the DevTools protocol's `Emulation.UserAgentMetadata`. */
export interface UserAgentMetadata {
  brands: Brand[]
  fullVersionList: Brand[]
  fullVersion: string
  platform: string
  platformVersion: string
  architecture: string
  model: string
  mobile: boolean
  bitness: string
  wow64: boolean
  formFactors: string[]
}

export interface BrowserIdentity {
  userAgent: string
  metadata: UserAgentMetadata
}

/** What Chromium itself would report about the machine: `process.arch` and the OS version. */
export interface Machine {
  arch: string
  platformVersion: string
}

/**
 * Desktop Chrome of Chromium's own version: the reduced user agent Chrome sends
 * (`Chrome/<major>.0.0.0`, without the `Electron/x` and app `<name>/<version>`
 * tokens) and the brands Chrome lists, in Chrome's own GREASE order.
 */
export function browserIdentity(chromiumUserAgent: string, app: { name: string; version: string }, machine: Machine): BrowserIdentity {
  const stripped = withoutAppTokens(chromiumUserAgent, app)
  const fullVersion = /Chrome\/(\d+(?:\.\d+)*)/.exec(stripped)?.[1] ?? '0.0.0.0'
  const major = fullVersion.split('.')[0] ?? '0'
  const userAgent = browserUserAgent(chromiumUserAgent, app)
  return {
    userAgent,
    metadata: {
      brands: chromeBrands(Number(major), major, false),
      fullVersionList: chromeBrands(Number(major), fullVersion, true),
      fullVersion,
      platform: platformOf(stripped),
      platformVersion: machine.platformVersion,
      architecture: machine.arch.startsWith('arm') ? 'arm' : 'x86',
      model: '',
      mobile: false,
      bitness: machine.arch === 'ia32' || machine.arch === 'arm' ? '32' : '64',
      wow64: false,
      formFactors: ['Desktop'],
    },
  }
}

/**
 * The Browser Tabs' user agent: Chromium's own, without the `Electron/x.y.z`
 * token and the app's `<name>/<version>` token, and with the Chrome version
 * reduced to `<major>.0.0.0`, as Chrome itself has sent it since version 110.
 */
export function browserUserAgent(userAgent: string, app: { name: string; version: string }): string {
  return withoutAppTokens(userAgent, app).replace(/Chrome\/(\d+)\.\S+/, 'Chrome/$1.0.0.0')
}

function withoutAppTokens(userAgent: string, app: { name: string; version: string }): string {
  return userAgent
    .split(` ${app.name}/${app.version}`)
    .join('')
    .replace(/ Electron\/\S+/, '')
}

/**
 * Chrome's brand list for a major version: "Google Chrome", "Chromium" and a
 * GREASE brand, named and ordered by the version as Chromium's
 * `GetUserAgentBrandList` does it, so the list is the one Chrome of that
 * version sends. In the full version list the GREASE brand's version is `<n>.0.0.0`.
 */
function chromeBrands(major: number, version: string, full: boolean): Brand[] {
  const chars = ' (:-./);=?_'
  const greaseVersion = ['8', '99', '24'][major % 3] ?? '8'
  const grease: Brand = {
    brand: `Not${chars.charAt(major % chars.length)}A${chars.charAt((major + 1) % chars.length)}Brand`,
    version: full ? `${greaseVersion}.0.0.0` : greaseVersion,
  }
  const chromium: Brand = { brand: 'Chromium', version }
  const chrome: Brand = { brand: 'Google Chrome', version }
  // Chromium's six orders of [grease, Chromium, Chrome], picked by the major version.
  const orders: Brand[][] = [
    [grease, chromium, chrome],
    [grease, chrome, chromium],
    [chromium, grease, chrome],
    [chrome, grease, chromium],
    [chromium, chrome, grease],
    [chrome, chromium, grease],
  ]
  return orders[major % orders.length] ?? [grease, chromium, chrome]
}

function platformOf(userAgent: string): string {
  if (userAgent.includes('Macintosh')) return 'macOS'
  if (userAgent.includes('Windows')) return 'Windows'
  if (userAgent.includes('CrOS')) return 'Chrome OS'
  if (userAgent.includes('Android')) return 'Android'
  return 'Linux'
}

const quoted = (value: string) => `"${value}"`
const brandList = (brands: Brand[]) => brands.map(({ brand, version }) => `${quoted(brand)};v=${quoted(version)}`).join(', ')
const boolean = (value: boolean) => (value ? '?1' : '?0')

/** Each client hint's header value: the three low-entropy hints, then the ones a site must ask for. */
export function clientHintValues(metadata: UserAgentMetadata): Record<string, string> {
  return {
    'sec-ch-ua': brandList(metadata.brands),
    'sec-ch-ua-mobile': boolean(metadata.mobile),
    'sec-ch-ua-platform': quoted(metadata.platform),
    'sec-ch-ua-platform-version': quoted(metadata.platformVersion),
    'sec-ch-ua-arch': quoted(metadata.architecture),
    'sec-ch-ua-bitness': quoted(metadata.bitness),
    'sec-ch-ua-model': quoted(metadata.model),
    'sec-ch-ua-full-version': quoted(metadata.fullVersion),
    'sec-ch-ua-full-version-list': brandList(metadata.fullVersionList),
    'sec-ch-ua-wow64': boolean(metadata.wow64),
    'sec-ch-ua-form-factors': metadata.formFactors.map(quoted).join(', '),
  }
}

/** The hints Chrome sends on every secure request, asked for or not. */
const LOW_ENTROPY = new Set(['sec-ch-ua', 'sec-ch-ua-mobile', 'sec-ch-ua-platform'])

/** The `Sec-CH-UA-*` hints an `Accept-CH` (or `Critical-CH`) header asks for, lower-cased. */
export function requestedHints(acceptCh: string): Set<string> {
  return new Set(
    acceptCh
      .split(',')
      .map((hint) => hint.trim().toLowerCase())
      .filter((hint) => hint.startsWith('sec-ch-ua')),
  )
}

/**
 * A request's headers with the UA-CH ones made Chrome's: every `Sec-CH-UA-*`
 * header Chromium wrote is dropped, then the low-entropy hints and those the
 * origin asked for (`requested`) are written from `metadata`. Over plain http
 * to a host that isn't local, Chrome sends no hints at all, and neither does this.
 */
export function withClientHints(
  headers: Record<string, string>,
  url: string,
  metadata: UserAgentMetadata,
  requested: ReadonlySet<string>,
): Record<string, string> {
  const out: Record<string, string> = {}
  for (const [name, value] of Object.entries(headers)) if (!name.toLowerCase().startsWith('sec-ch-ua')) out[name] = value
  if (!isSecure(url)) return out
  for (const [name, value] of Object.entries(clientHintValues(metadata))) {
    if (LOW_ENTROPY.has(name) || requested.has(name)) out[name] = value
  }
  return out
}

function isSecure(url: string): boolean {
  try {
    const { protocol, hostname } = new URL(url)
    if (protocol === 'https:' || protocol === 'wss:') return true
    return hostname === 'localhost' || hostname.endsWith('.localhost') || hostname === '127.0.0.1' || hostname === '[::1]'
  } catch {
    return false
  }
}
