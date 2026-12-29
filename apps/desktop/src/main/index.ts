import { app, BrowserWindow, clipboard, dialog, net, protocol, safeStorage, session, shell } from 'electron'
import { rename } from 'node:fs/promises'
import { basename, join } from 'node:path'
import { pathToFileURL } from 'node:url'
import { z } from 'zod'
import { createBackend } from './backend'
import { BROWSER_PARTITION } from '../shared/api'
import { hardenGuest, wireGuest } from './browserGuests'
import { browserIdentity } from './browserIdentity'
import { wireBrowserIdentity, wireBrowserSession } from './browserSession'
import { CHIP_TEXT_CAP } from './contextChips'
import { readPageText } from './pageText'
import { parsePushDelays } from './pushDelays'
import { sdkClaudeCodeVersion } from './claudeSdkVersion'
import { serveApi } from './ipc'
import { installMenu } from './menu'
import { contentTypeOf, WORKSPACE_FILE_SCHEME } from './workspaceFiles'
import type { SecretStore } from './calendarAccounts'
import { createSilentEngine } from './localVoice'
import { findCodeCommand, openInVSCode, runCodeCommand, type VSCodeHost } from './vsCode'
import { onWillQuit } from './willQuit'

/**
 * Calendar account secrets go through Electron's safeStorage (the OS keychain,
 * DPAPI or a Linux keyring), with the async API: the sync one is gone in
 * Electron 46. Where Linux has no keyring the backend is `basic_text`, which
 * is reported to the Settings view rather than passed off as safe.
 */
const keychainSecrets: SecretStore = {
  info: () => ({
    available: app.isReady() && safeStorage.isEncryptionAvailable(),
    backend: process.platform === 'linux' ? safeStorage.getSelectedStorageBackend() : process.platform === 'darwin' ? 'keychain' : 'dpapi',
  }),
  encrypt: async (plain) => (await safeStorage.encryptStringAsync(plain)).toString('base64'),
  decrypt: async (cipher) => (await safeStorage.decryptStringAsync(Buffer.from(cipher, 'base64'))).result,
}

// Workspace files the page loads as URLs (a PDF in an iframe) come from this
// scheme, served below once the app is ready. Standard and secure, so an
// iframe may load it from the app's own page.
protocol.registerSchemesAsPrivileged([
  { scheme: WORKSPACE_FILE_SCHEME, privileges: { standard: true, secure: true, supportFetchAPI: true, stream: true } },
])

// Lets end-to-end tests (and anyone keeping two setups apart) use their own state folder.
if (process.env.PROJECT_MANAGER_USER_DATA) app.setPath('userData', process.env.PROJECT_MANAGER_USER_DATA)

/** End-to-end tests point Google Calendar accounts at a fake Google; everyone else gets the real one. */
const fakeGoogle = process.env.PROJECT_MANAGER_GOOGLE_URL
const googleEndpoints = fakeGoogle ? { auth: `${fakeGoogle}/auth`, token: `${fakeGoogle}/token`, api: `${fakeGoogle}/calendar/v3` } : undefined

/** End-to-end tests point Read aloud at a fake Azure Speech; everyone else gets the real one. */
const fakeAzureSpeech = process.env.PROJECT_MANAGER_AZURE_SPEECH_URL

/** End-to-end tests turn Read aloud's audio cache off, or size it (Work Item 190); everyone else gets the default. */
const speechCacheBytes = process.env.PROJECT_MANAGER_SPEECH_CACHE_BYTES ? Number(process.env.PROJECT_MANAGER_SPEECH_CACHE_BYTES) : undefined

/**
 * End-to-end tests shorten, or lengthen, how long text edits wait before a push
 * to Azure DevOps (ADO #582); everyone else gets the default.
 */
const syncPushDelays = parsePushDelays(process.env.PROJECT_MANAGER_SYNC_TEXT_PUSH_MS)

/**
 * End-to-end tests download a small stand-in for the local voice's model from
 * their own server, and have an engine that makes silence speak for it: the
 * real model is 334 MB. Everyone else gets the real model and Kokoro.
 */
const fakeLocalModel =
  process.env.PROJECT_MANAGER_LOCAL_MODEL_URL && process.env.PROJECT_MANAGER_LOCAL_MODEL_SHA256
    ? { url: process.env.PROJECT_MANAGER_LOCAL_MODEL_URL, sha256: process.env.PROJECT_MANAGER_LOCAL_MODEL_SHA256 }
    : undefined
const silentLocalVoice = process.env.PROJECT_MANAGER_E2E_LOCAL_VOICE === 'silent'

/**
 * End-to-end tests run the app in the background, so a run doesn't take over
 * the machine: its windows are never shown, so nothing reaches the screen,
 * and on macOS it has no Dock icon. Only the test helper sets this.
 */
const inBackground = process.env.PROJECT_MANAGER_E2E_BACKGROUND === '1'

/**
 * End-to-end tests move trashed files into this folder rather than the OS
 * trash, so a run never fills the machine's Trash. Only the test helper sets it.
 */
const e2eTrash = process.env.PROJECT_MANAGER_E2E_TRASH

/**
 * End-to-end tests only: the `code` command Open in VS Code runs (Work Item
 * 214), a fake that records what it's given, or `none` for no `code` at all,
 * so a run never opens the machine's VS Code.
 */
const e2eCodeCommand = process.env.PROJECT_MANAGER_E2E_CODE_COMMAND

/**
 * End-to-end tests only: the T3 the Chat runs on, as JSON: its throwaway `home`, and the `env` its `t3` is
 * found in and run with, on top of the app's, the `appFolders` a T3 app is looked for in (none by default), and the `port` of a server the app starts on it. The user's own T3 home and T3 app are then left alone (Work Item 269).
 */
const e2eT3 = process.env.PROJECT_MANAGER_E2E_T3 ? readE2eT3(process.env.PROJECT_MANAGER_E2E_T3) : undefined

/** One that can't be read leaves the Chat without a T3, rather than on the user's own. */
function readE2eT3(json: string): { home: string; env: Record<string, string>; appFolders: string[]; port?: number } {
  try {
    return z.object({ home: z.string().min(1), env: z.record(z.string(), z.string()), appFolders: z.array(z.string()).default([]), port: z.number().int().optional() }).parse(JSON.parse(json))
  } catch (error) {
    console.error("PROJECT_MANAGER_E2E_T3 can't be read, so the Chat has no T3:", error)
    return { home: join(app.getPath('temp'), 'pm-no-t3'), env: { PATH: '', SHELL: '/usr/bin/false' }, appFolders: [] }
  }
}

const vsCodeHost: VSCodeHost = {
  findCode: async () => (e2eCodeCommand ? (e2eCodeCommand === 'none' ? null : e2eCodeCommand) : findCodeCommand()),
  runCode: (command, fullPath) => runCodeCommand(command, fullPath),
  // Read when asked, so a test can stand in for it.
  vscodeUrlHandler: async () => app.getApplicationNameForProtocol('vscode://'),
  openExternal: (url) => shell.openExternal(url),
}

/** The Browser Tabs' session, once wired at ready: it knows which files it downloaded. */
let browserSession: ReturnType<typeof wireBrowserSession> | undefined

/** The app's shortcuts a Browser Tab's page passes on, as the windows last said (`app.setBrowserShortcuts`); the same in every window. */
let browserShortcuts: readonly string[] = []

const backend = createBackend({
  serveWorkItemTools: true,
  userDataDir: app.getPath('userData'),
  googleEndpoints,
  azureSpeechUrl: fakeAzureSpeech,
  speechCacheBytes,
  syncPushDelays,
  localModelSource: fakeLocalModel,
  localVoiceEngine: silentLocalVoice ? createSilentEngine() : undefined,
  claudeSdkVersion: sdkClaudeCodeVersion(),
  devBuild: !app.isPackaged,
  t3: e2eT3 && { home: e2eT3.home, env: { ...process.env, ...e2eT3.env }, appFolders: e2eT3.appFolders, port: e2eT3.port, listApps: async () => [] },
  openExternal: (url) => shell.openExternal(url),
  trashItem: e2eTrash ? (fullPath) => rename(fullPath, join(e2eTrash, basename(fullPath))) : (fullPath) => shell.trashItem(fullPath),
  showInFolder: (fullPath) => shell.showItemInFolder(fullPath),
  launchVSCode: (fullPath) => openInVSCode(fullPath, vsCodeHost),
  copyText: (text) => clipboard.writeText(text),
  // Electron resolves to the reason it couldn't open the file, or '' once it has.
  openPath: async (fullPath) => {
    const problem = await shell.openPath(fullPath)
    if (problem) throw new Error(problem)
  },
  secrets: keychainSecrets,
  // Signs out of every site in Browser Tabs: cookies, storage and cache of their one session (Work Item 35).
  clearBrowsingData: async () => {
    const browsing = session.fromPartition(BROWSER_PARTITION)
    await browsing.clearStorageData()
    await browsing.clearCache()
  },
  // A Browser Tab chip's page text, read from its guest when a Chat message is sent (Work Item 39).
  // Twice what a message carries, so the Chat can say the page was cut short.
  pageText: (guestId) => readPageText(guestId, { maxChars: 2 * CHIP_TEXT_CAP }),
  setBrowserShortcuts: (shortcuts) => {
    browserShortcuts = shortcuts
  },
  showDownload: (path) => browserSession?.showDownload(path),
  host: {
    openWindow: () => createWindow().id,
    focusWindow: (id) => {
      const window = BrowserWindow.fromId(id)
      if (window?.isMinimized()) window.restore()
      if (!inBackground) window?.focus()
    },
    workspaceOpened: (id, workspacePath) => {
      void backend.windowBounds(workspacePath).then((bounds) => {
        const window = BrowserWindow.fromId(id)
        if (bounds && window && !window.isDestroyed()) window.setBounds(bounds)
      })
      // The recent list changed, so Open Recent changes too.
      void installMenu(backend, createWindow)
    },
    send: (id, event, payload) => {
      const window = BrowserWindow.fromId(id)
      if (window && !window.isDestroyed()) window.webContents.send(`event:${event}`, payload)
    },
  },
  pickFolder: async () => {
    // The e2e suite can't drive the OS dialog, so it names the folder the picker returns.
    if (process.env.PROJECT_MANAGER_E2E_PICK_FOLDER) return process.env.PROJECT_MANAGER_E2E_PICK_FOLDER
    const parent = BrowserWindow.getFocusedWindow()
    const options: Electron.OpenDialogOptions = { properties: ['openDirectory', 'createDirectory'] }
    const result = parent ? await dialog.showOpenDialog(parent, options) : await dialog.showOpenDialog(options)
    return result.canceled ? null : (result.filePaths[0] ?? null)
  },
})

function createWindow(): BrowserWindow {
  const window = new BrowserWindow({
    width: 1400,
    height: 900,
    show: false,
    title: 'Project Manager',
    webPreferences: {
      preload: join(__dirname, '../preload/index.js'),
      contextIsolation: true,
      sandbox: true,
      nodeIntegration: false,
      // Browser Tabs (Work Item 29) are <webview>s; `will-attach-webview` below sets their terms.
      webviewTag: true,
      // In the background the window is never shown; without throttling its page still renders and runs its timers.
      ...(inBackground ? { backgroundThrottling: false } : {}),
    },
  })
  const id = window.id

  // A Browser Tab's page runs sandboxed, in its own session, on the web only, whatever the tag asked for.
  window.webContents.on('will-attach-webview', (event, webPreferences, params) => {
    const verdict = hardenGuest(webPreferences, params)
    if (!verdict.allow) {
      console.warn(`Refused a Browser Tab: ${verdict.reason}`)
      event.preventDefault()
    }
  })
  window.webContents.on('did-attach-webview', (_event, guest) => wireGuest(guest, window, { inBackground, appShortcuts: () => browserShortcuts }))

  // Remember each Workspace's window size and position.
  let saveTimer: NodeJS.Timeout | undefined
  const saveBounds = () => {
    clearTimeout(saveTimer)
    if (!window.isDestroyed()) void backend.saveWindowBounds(id, window.getNormalBounds())
  }
  const saveBoundsSoon = () => {
    clearTimeout(saveTimer)
    saveTimer = setTimeout(saveBounds, 300)
  }
  window.on('resize', saveBoundsSoon)
  window.on('move', saveBoundsSoon)
  window.on('close', saveBounds)
  window.on('closed', () => backend.windowClosed(id))
  // A reload (⌘R in development) starts the renderer afresh: end the Terminals the old page was running.
  window.webContents.on('did-start-navigation', (details) => {
    if (details.isMainFrame && !details.isSameDocument) backend.windowReloaded(id)
  })

  // The renderer never navigates away or opens windows of its own; links go to the system browser.
  window.webContents.setWindowOpenHandler(({ url }) => {
    if (/^https?:/.test(url)) void shell.openExternal(url)
    return { action: 'deny' }
  })
  window.webContents.on('will-navigate', (event) => event.preventDefault())
  // A gone or hung renderer leaves a blank window: say so in the log, which otherwise says nothing (Work Item 128).
  window.webContents.on('render-process-gone', (_event, details) => console.error(`The window's renderer is gone: ${details.reason} (exit code ${details.exitCode})`))
  window.on('unresponsive', () => console.error('The window stopped responding'))
  window.on('responsive', () => console.error('The window is responding again'))

  window.once('ready-to-show', () => {
    if (!inBackground) window.show()
  })
  if (process.env.ELECTRON_RENDERER_URL) void window.loadURL(process.env.ELECTRON_RENDERER_URL)
  else void window.loadFile(join(__dirname, '../renderer/index.html'))
  return window
}

/** Serves `pm-file:` URLs: only a file inside the Workspace the URL's token names, read-only. */
function serveWorkspaceFiles() {
  protocol.handle(WORKSPACE_FILE_SCHEME, async (request) => {
    const full = backend.workspaceFileFor(request.url)
    if (!full) return new Response('Not found', { status: 404 })
    const file = await net.fetch(pathToFileURL(full).toString())
    if (!file.ok) return new Response('Not found', { status: 404 })
    return new Response(file.body, {
      status: 200,
      headers: { 'Content-Type': contentTypeOf(full), 'Content-Disposition': 'inline' },
    })
  })
}

void app.whenReady().then(async () => {
  if (inBackground && process.platform === 'darwin') app.setActivationPolicy('accessory')
  serveWorkspaceFiles()
  // Browser Tabs say they are desktop Chrome, in the user agent and the client hints alike, so sign-in pages don't refuse them as embedded (Work Items 35 and 249).
  const browsing = session.fromPartition(BROWSER_PARTITION)
  wireBrowserIdentity(
    browsing,
    browserIdentity(browsing.getUserAgent(), { name: app.getName(), version: app.getVersion() }, { arch: process.arch, platformVersion: process.getSystemVersion() }),
    join(__dirname, '../preload/browserPage.js'),
  )
  // Their downloads go to the Downloads folder, and their permission requests are denied or asked about (Work Item 36).
  browserSession = wireBrowserSession(browsing, { downloadsFolder: () => app.getPath('downloads') })
  serveApi(backend)
  await installMenu(backend, createWindow)
  createWindow()
  app.on('activate', () => {
    if (BrowserWindow.getAllWindows().length === 0) createWindow()
  })
})

// Windows send their last layout save as they close; quit only once it and the Browser Tabs' cookies are on disk.
app.on(
  'will-quit',
  onWillQuit({
    close: () => backend.closeAllClaudeSessions(),
    // Browser Tabs' sign-ins are cookies Chromium writes to disk only now and then: write them now, so they outlast the quit.
    settled: () => Promise.allSettled([backend.settled(), session.fromPartition(BROWSER_PARTITION).cookies.flushStore()]),
    quit: () => app.quit(),
  }),
)

app.on('window-all-closed', () => {
  if (process.platform !== 'darwin') app.quit()
})
