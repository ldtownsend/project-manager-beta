/**
 * The `/command` autocomplete in the Chat's message box: which word is being typed
 * as a command, which of Claude Code's commands it matches, and how completing one
 * changes the message.
 */

export interface NamedCommand {
  /** As Claude Code lists it: `commit`, or a plugin's `mattpocock-skills:tdd`. */
  name: string
}

/**
 * The command being typed, when the message ends in a `/word` that starts the message
 * or follows a space: `/co` → `co`, `look at /co` → `co`, `src/co` → undefined.
 * An empty string means a bare `/`, which lists everything.
 */
export function commandQuery(draft: string): string | undefined {
  return /(?:^|\s)\/(\S*)$/.exec(draft)?.[1]
}

/**
 * The commands `typed` could be the start of: their whole name, or the part after a
 * plugin's prefix, so `/tdd` and `/ask-matt` find `mattpocock-skills:tdd` and
 * `mattpocock-skills:ask-matt` as Claude Code's own picker does. Case doesn't matter.
 */
export function commandMatches<T extends NamedCommand>(commands: readonly T[], typed: string): T[] {
  const wanted = typed.toLowerCase()
  return commands.filter((command) => {
    const name = command.name.toLowerCase()
    return name.startsWith(wanted) || name.slice(name.lastIndexOf(':') + 1).startsWith(wanted)
  })
}

/** The message with the `/word` being typed at its end replaced by the chosen command, ready for its arguments. */
export function completeCommand(draft: string, name: string): string {
  return draft.replace(/\/\S*$/, `/${name} `)
}
