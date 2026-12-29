import { commandRegistry, getCommandBinding, sortCommandBinding, type CommandId } from '@pm/editor-ui/commands'

/** ⌘L on macOS, Ctrl+L elsewhere: the shortcut that focuses a Browser Tab's URL bar. */
export const FOCUS_URL_BAR = 'CmdOrCtrl+L'

/**
 * App commands a page keeps: they act on a Note or Canvas being edited, and
 * web apps use the same keys (Ctrl+S, Ctrl+/) for their own. Read aloud
 * (Work Item 148) reads Notes and Work Items, not pages, so its key stays the page's.
 */
const LEFT_TO_THE_PAGE: readonly CommandId[] = [
  'app.save',
  'app.format-menu',
  'app.read-aloud',
  'app.read-aloud-here',
  // A Work Item tab's back and forward (Work Item 189) do nothing in a Browser Tab, and a page has its own uses for the keys.
  'app.work-item-back',
  'app.work-item-forward',
]

/**
 * Read aloud's playback keys (Work Item 151) are the app's only while
 * something is being read; the rest of the time a page keeps them, as a Note does.
 */
const ONLY_WHILE_READING: readonly CommandId[] = ['app.read-aloud-next', 'app.read-aloud-previous']

/**
 * The text-formatting keys (bold, italic, underline, link) a page keeps
 * whatever app command they're bound to: web editors (Outlook, Word, Google
 * Docs) need them. ⌘B is the app's Toggle Sidebar, but in a page it is Bold.
 */
const FORMATTING_KEYS = new Set(['CmdOrCtrl+B', 'CmdOrCtrl+I', 'CmdOrCtrl+U', 'CmdOrCtrl+K'])

/**
 * The shortcuts a Browser Tab's page passes on to the app (Work Item 32): every
 * app command's but on a formatting key (the editor's formatting keys stay the
 * page's too), and ⌘L to the tab's own URL bar. `reading`: something is being
 * read aloud, so its playback keys are the app's too.
 */
export function browserShortcuts(reading = false): string[] {
  const commands = (Object.keys(commandRegistry) as CommandId[]).filter(
    (id) => id.startsWith('app.') && !LEFT_TO_THE_PAGE.includes(id) && (reading || !ONLY_WHILE_READING.includes(id)),
  )
  const bindings = commands
    .map(getCommandBinding)
    .filter((binding): binding is string => !!binding && !FORMATTING_KEYS.has(sortCommandBinding(binding)))
  return [...bindings, FOCUS_URL_BAR]
}
