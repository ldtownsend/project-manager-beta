import type { BrowserWindow, WebContents } from 'electron'
import type { BrowserShortcut } from '../shared/api'
import { sendToWindow } from './windowEvents'

/**
 * The app's shortcuts in a Browser Tab's page (Work Item 32): which keys they
 * are, and taking them from the page for the window.
 */

/** What `before-input-event` says about a key, as far as `isAppShortcut` reads it. */
export type KeyInput = Pick<Electron.Input, 'type' | 'key' | 'code' | 'control' | 'meta' | 'alt' | 'shift'>

/** Shifted punctuation is matched by its physical key, as the app's own shortcuts are (`withBaseKey` in editor-ui). */
const PUNCTUATION: Record<string, string> = {
  Backslash: '\\',
  BracketLeft: '[',
  BracketRight: ']',
  Backquote: '`',
  Slash: '/',
  Comma: ',',
  Period: '.',
  Semicolon: ';',
  Quote: "'",
  Minus: '-',
  Equal: '=',
}
const NAMED_KEYS: Record<string, string> = { ' ': 'space', arrowup: 'up', arrowdown: 'down', arrowleft: 'left', arrowright: 'right' }

/** The key a shortcut names, the way `keymatch` reads it: by code for letters and digits, so a modifier can't change it. */
function baseKey({ key, code, shift }: KeyInput): string {
  if (/^Key[A-Z]$/.test(code)) return code.slice(3).toLowerCase()
  if (/^Digit[0-9]$/.test(code)) return code.slice(5)
  if (shift && PUNCTUATION[code]) return PUNCTUATION[code]
  const lower = key.toLowerCase()
  return NAMED_KEYS[lower] ?? lower
}

/** Whether `input` presses `shortcut` (an accelerator like `CmdOrCtrl+Shift+\\`), with ⌘ for CmdOrCtrl on macOS and Ctrl elsewhere. */
function presses(input: KeyInput, shortcut: string, platform: NodeJS.Platform): boolean {
  const parts = shortcut.split('+')
  // A shortcut on the + key ends in an empty part.
  const key = (parts.pop() || '+').toLowerCase()
  const want = { control: false, meta: false, alt: false, shift: false }
  for (const part of parts.map((modifier) => modifier.toLowerCase())) {
    if (part === 'cmdorctrl' || part === 'commandorcontrol') want[platform === 'darwin' ? 'meta' : 'control'] = true
    else if (part === 'ctrl' || part === 'control') want.control = true
    else if (part === 'cmd' || part === 'command' || part === 'meta' || part === 'super') want.meta = true
    else if (part === 'alt' || part === 'option') want.alt = true
    else if (part === 'shift') want.shift = true
  }
  return (
    baseKey(input) === key && input.control === want.control && input.meta === want.meta && input.alt === want.alt && input.shift === want.shift
  )
}

/**
 * Whether a key pressed in a Browser Tab's page is one of the app's shortcuts
 * (Work Item 32), which the app takes from the page. Any other key, typing in
 * a form or copy and paste, stays with the page.
 */
export function isAppShortcut(input: KeyInput, shortcuts: readonly string[], platform: NodeJS.Platform): boolean {
  return input.type === 'keyDown' && shortcuts.some((shortcut) => presses(input, shortcut, platform))
}

/**
 * The app's shortcuts pass through a page that has the keyboard (Work Item
 * 32), as a Terminal passes them through xterm: the page never sees them, and
 * the window gets each as a `browser.shortcut` event to run as its own keydown.
 */
export function passShortcutsThrough(guest: WebContents, window: BrowserWindow, appShortcuts: () => readonly string[]): void {
  guest.on('before-input-event', (event, input) => {
    if (!isAppShortcut(input, appShortcuts(), process.platform)) return
    event.preventDefault()
    const shortcut: BrowserShortcut = {
      key: input.key,
      code: input.code,
      ctrlKey: input.control,
      metaKey: input.meta,
      altKey: input.alt,
      shiftKey: input.shift,
    }
    sendToWindow(window, 'browser.shortcut', shortcut)
  })
}

