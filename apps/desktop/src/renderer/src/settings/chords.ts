import {
  commandRegistry,
  findCommandBindingConflicts,
  resolveCommandBinding,
  sortCommandBinding,
  type CommandBindings,
  type CommandDefinition,
  type CommandId,
} from '@pm/editor-ui/commands'

/**
 * Keyboard shortcuts as the Settings page records them (Work Item 163): a
 * pressed chord becomes an accelerator in the registry's form,
 * `CmdOrCtrl+Shift+K`, so what is recorded is what `keymatch` fires on.
 */

/** What `chordFromEvent` reads off a keydown. */
export interface PressedKey {
  key: string
  code: string
  ctrlKey: boolean
  metaKey: boolean
  altKey: boolean
  shiftKey: boolean
}

/** Shifted punctuation is named by its physical key, as `withBaseKey` in editor-ui matches it. */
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

/** Keys that are only modifiers: a chord isn't complete while one of these is the key. */
const MODIFIER_KEYS = new Set(['Control', 'Meta', 'Alt', 'Shift', 'AltGraph', 'CapsLock', 'Fn', 'OS'])

/** Named keys, in the spelling `keymatch` lowercases to match `event.key`. */
const NAMED_KEYS: Record<string, string> = {
  ' ': 'Space',
  ArrowUp: 'Up',
  ArrowDown: 'Down',
  ArrowLeft: 'Left',
  ArrowRight: 'Right',
}

/**
 * The accelerator a keydown presses, or null when it is no chord: a modifier
 * on its own, or a printable key without ⌘, Ctrl or Alt (typing, not a
 * shortcut). Function keys and the navigation keys may stand alone.
 * `mac` decides what CmdOrCtrl means: ⌘ there, Ctrl elsewhere.
 */
export function chordFromEvent(event: PressedKey, mac: boolean): string | null {
  if (MODIFIER_KEYS.has(event.key)) return null
  const key = baseKey(event)
  if (!key) return null
  const parts: string[] = []
  if (mac ? event.metaKey : event.ctrlKey) parts.push('CmdOrCtrl')
  if (mac && event.ctrlKey) parts.push('Ctrl')
  if (event.altKey) parts.push('Alt')
  if (event.shiftKey) parts.push('Shift')
  if (!mac && event.metaKey) parts.push('Super')
  const standsAlone = /^F\d{1,2}$/.test(key) || ['Up', 'Down', 'Left', 'Right', 'Home', 'End', 'PageUp', 'PageDown', 'Insert', 'Delete'].includes(key)
  if (!standsAlone && !parts.some((part) => part !== 'Shift')) return null
  return [...parts, key].join('+')
}

/** The key a chord names, the way `keymatch` reads it: by code for letters and digits, so Shift or Option can't change it. */
function baseKey({ key, code, shiftKey }: PressedKey): string | null {
  if (/^Key[A-Z]$/.test(code)) return code.slice(3)
  if (/^Digit[0-9]$/.test(code)) return code.slice(5)
  if (shiftKey && PUNCTUATION[code]) return PUNCTUATION[code]
  if (key in NAMED_KEYS) return NAMED_KEYS[key]!
  if (key === 'Escape' || key === 'Dead' || key === 'Unidentified' || key === 'Enter' || key === 'Tab') return null
  if (key.length === 1) return key
  return key
}

/**
 * The commands sharing `id`'s shortcut that the page shows as a conflict:
 * `findCommandBindingConflicts` less the pair the registry lets share a key
 * (`allowConflictWith` both ways, as Bold and Toggle Sidebar do).
 */
export function shownConflicts(id: CommandId, bindings: CommandBindings): CommandId[] {
  const command: CommandDefinition = commandRegistry[id]
  return findCommandBindingConflicts(id, bindings).filter((other) => {
    const otherCommand: CommandDefinition = commandRegistry[other]
    return !(command.allowConflictWith === other && otherCommand.allowConflictWith === id)
  })
}

/** Every command bound to `chord`, as the record-keys filter lists them. */
export function commandsOnChord(chord: string, bindings: CommandBindings): CommandId[] {
  const wanted = sortCommandBinding(chord)
  return (Object.keys(commandRegistry) as CommandId[]).filter((id) => {
    const binding = resolveCommandBinding(id, bindings)
    return binding !== null && sortCommandBinding(binding) === wanted
  })
}
