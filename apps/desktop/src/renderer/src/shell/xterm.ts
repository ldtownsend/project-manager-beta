import { isAssignedShortcut } from '@pm/editor-ui/commands/react'
import { FitAddon } from '@xterm/addon-fit'
import { Terminal } from '@xterm/xterm'
import '@xterm/xterm/css/xterm.css'

/** Opens the app's terminal view in `host`: a Terminal's, and a Provider's sign-in. `fitToHost` fits it to its box, once that has a size. */
export function openXterm(host: HTMLElement): { terminal: Terminal; fitToHost: () => void } {
  const terminal = new Terminal({
    fontFamily: 'Menlo, Consolas, monospace',
    fontSize: 12,
    scrollback: 10_000,
    cursorBlink: true,
    // Option sends Meta on macOS, as the shell's and Claude Code's shortcuts expect.
    macOptionIsMeta: true,
  })
  const fit = new FitAddon()
  terminal.loadAddon(fit)
  terminal.open(host)
  // The app's shortcuts (⌘W, ⌘`, ⌘\ …) go to the app rather than to the shell.
  terminal.attachCustomKeyEventHandler((event) => !(event.type === 'keydown' && isAssignedShortcut(event)))
  return {
    terminal,
    fitToHost: () => {
      if (host.clientWidth > 0 && host.clientHeight > 0) fit.fit()
    },
  }
}
