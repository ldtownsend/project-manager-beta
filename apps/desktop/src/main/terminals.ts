import { userInfo } from 'node:os'
import * as pty from 'node-pty'
import type { ApiEvent, ApiEvents } from '../shared/api'

type Size = { cols: number; rows: number }
type Send = <E extends ApiEvent>(windowId: number, event: E, payload: ApiEvents[E]) => void

interface Terminal {
  /** Set once the shell has started. */
  process?: pty.IPty
  /** The latest size asked for, so a resize that lands while the folder is still being found isn't lost. */
  size: Size
  /** Killed by the window: its output and exit are no longer the window's business. */
  killed: boolean
}

/**
 * The shell a Terminal runs, with its arguments: the user's own (`$SHELL`, else
 * the one their account names, else zsh on macOS) as a login shell, the way a
 * terminal app starts it (Work Item 242). On Windows, `ComSpec`.
 */
export function loginShell(env: NodeJS.ProcessEnv, platform: NodeJS.Platform = process.platform): { file: string; args: string[] } {
  if (platform === 'win32') return { file: env.ComSpec || 'cmd.exe', args: [] }
  return { file: env.SHELL || accountShell() || (platform === 'darwin' ? '/bin/zsh' : '/bin/sh'), args: ['-l'] }
}

function accountShell(): string | null {
  try {
    return userInfo().shell
  } catch {
    return null
  }
}

/** The app's environment as the shell gets it: the user's own, with a terminal type. */
function shellEnv(env: NodeJS.ProcessEnv): Record<string, string> {
  const set: Record<string, string> = {}
  for (const [name, value] of Object.entries(env)) if (value !== undefined) set[name] = value
  return { ...set, TERM: 'xterm-256color', COLORTERM: 'truecolor' }
}

/**
 * The Terminals' processes: the user's login shell, one pty per Terminal,
 * keyed by window and the renderer's Terminal id so a window only ever reaches
 * its own. A Terminal is a plain terminal (Work Item 242): a `claude` typed in
 * it gets no app plugin, tools or Workspace arguments, as in any other terminal.
 */
export function createTerminals({ env, send }: { env: NodeJS.ProcessEnv; send: Send }) {
  const terminals = new Map<string, Terminal>()
  const key = (windowId: number, id: string) => `${windowId} ${id}`

  function kill(windowId: number, id: string) {
    const terminal = terminals.get(key(windowId, id))
    if (!terminal) return
    terminals.delete(key(windowId, id))
    terminal.killed = true
    terminal.process?.kill()
  }

  return {
    /** `cwdOf` finds the folder it runs in; it's asked only once the Terminal is registered. */
    async spawn(windowId: number, cwdOf: () => Promise<string>, id: string, size: Size): Promise<void> {
      const k = key(windowId, id)
      if (terminals.has(k)) throw new Error(`Terminal ${id} is already running`)
      // Registered before anything awaits, so a kill or resize sent meanwhile still applies.
      const terminal: Terminal = { size, killed: false }
      terminals.set(k, terminal)

      let cwd: string
      try {
        cwd = await cwdOf()
      } catch (error) {
        if (terminals.get(k) === terminal) terminals.delete(k)
        throw error
      }
      if (terminal.killed) return
      const shell = loginShell(env)
      const child = pty.spawn(shell.file, shell.args, {
        name: 'xterm-256color',
        cols: terminal.size.cols,
        rows: terminal.size.rows,
        cwd,
        env: shellEnv(env),
      })
      terminal.process = child
      child.onData((data) => {
        if (!terminal.killed) send(windowId, 'terminal.data', { id, data })
      })
      child.onExit(({ exitCode }) => {
        if (terminal.killed) return
        terminals.delete(k)
        send(windowId, 'terminal.exit', { id, exitCode })
      })
    },
    write(windowId: number, id: string, data: string) {
      terminals.get(key(windowId, id))?.process?.write(data)
    },
    resize(windowId: number, id: string, size: Size) {
      const terminal = terminals.get(key(windowId, id))
      if (!terminal) return
      terminal.size = size
      terminal.process?.resize(size.cols, size.rows)
    },
    kill,
    /** Ends every Terminal a window had, when it closes or reloads. */
    killWindow(windowId: number) {
      for (const k of [...terminals.keys()]) {
        if (k.startsWith(`${windowId} `)) kill(windowId, k.slice(`${windowId} `.length))
      }
    },
    killAll() {
      for (const k of [...terminals.keys()]) {
        const [windowId, ...id] = k.split(' ')
        kill(Number(windowId), id.join(' '))
      }
    },
  }
}
