import { execFile, spawn, type ChildProcess } from 'node:child_process'
import { access, readdir } from 'node:fs/promises'
import { homedir } from 'node:os'
import { join } from 'node:path'
import { MINIMUM_T3_VERSION } from '../../shared/t3'
import { findCommand, withoutApiKey, type ClaudeCommand } from '../claudeCommand'

/** A `t3` that runs, with its version. */
export interface T3Command extends ClaudeCommand {
  version: string
}

export type FoundT3 =
  | { status: 'found'; command: T3Command }
  | { status: 'too-old'; version: string }
  /** The T3 app is installed, but there is no `t3` command that runs. */
  | { status: 'command-off' }
  | { status: 'no-t3' }

export interface FindT3Options {
  /** The T3 home, `~/.t3`: T3's own shim is in its `bin`, and every `t3` runs on it. */
  home: string
  env: NodeJS.ProcessEnv
  /** The folders the T3 app is installed in. */
  appFolders?: string[]
}

const VERSION_TIMEOUT_MS = 15_000

/**
 * Finds the installed `t3` (ADR 0015): on the PATH, the login shell's included,
 * as `claude` is; then T3's own shim, which stays when the command is switched
 * off in T3's Settings. One that doesn't run is passed over: the shim exits 127
 * once the T3 app is gone. With none, an installed T3 app means its command is off.
 */
export async function findT3({ home, env, appFolders = t3AppFolders(env) }: FindT3Options): Promise<FoundT3> {
  const onPath = await findCommand('t3', env)
  const shim = join(home, 'bin', process.platform === 'win32' ? 't3.cmd' : 't3')
  const candidates = [...(onPath ? [onPath] : []), { path: shim, env: withoutApiKey(env) }]

  let tooOld: string | undefined
  for (const candidate of candidates) {
    const command = { path: candidate.path, env: onHome(candidate.env, home) }
    const version = await versionOf(command)
    if (!version) continue
    if (isSupportedVersion(version)) return { status: 'found', command: { ...command, version } }
    tooOld ??= version
  }
  if (tooOld) return { status: 'too-old', version: tooOld }
  return { status: (await hasT3App(appFolders)) ? 'command-off' : 'no-t3' }
}

export function isSupportedVersion(version: string): boolean {
  const parts = numbers(version)
  const minimum = numbers(MINIMUM_T3_VERSION)
  for (let i = 0; i < minimum.length; i++) {
    const difference = (parts[i] ?? 0) - (minimum[i] ?? 0)
    if (difference !== 0) return difference > 0
  }
  return true
}

/** `0.1.18` or `0.1.19-nightly.3` as its three numbers. */
const numbers = (version: string) => (version.split('-')[0] ?? '').split('.').map(Number)

/**
 * The environment `t3` runs in: on this T3 home, and without the `T3CODE_*`
 * settings (a port, a dev URL) the app inherits when it's started from T3's own terminal.
 * FORCE_COLOR, which a test run sets, would put colour codes in the output the app reads.
 */
function onHome(env: Record<string, string>, home: string): Record<string, string> {
  const kept = Object.entries(env).filter(([name]) => !/^T3CODE_|^VITE_DEV_SERVER_URL$|^FORCE_COLOR$/i.test(name))
  return { ...Object.fromEntries(kept), T3CODE_HOME: home }
}

async function versionOf(command: ClaudeCommand): Promise<string | null> {
  const runs = await access(command.path).then(() => true, () => false)
  if (!runs) return null
  const output = await runT3(command, ['--version'], VERSION_TIMEOUT_MS).catch(() => '')
  return /\bv?(\d+\.\d+\.\d+\S*)/.exec(output)?.[1] ?? null
}

/** Runs a `t3` command to its end and returns what it printed; rejects when it fails, without its output. */
export function runT3(command: ClaudeCommand, args: string[], timeout: number): Promise<string> {
  const { file, args: fileArgs, verbatim } = commandLine(command, args)
  return new Promise((done, fail) => {
    execFile(
      file,
      fileArgs,
      { env: command.env, timeout, encoding: 'utf8', windowsHide: true, windowsVerbatimArguments: verbatim },
      (error, stdout) => (error ? fail(new Error(`The command "${args.slice(0, 3).join(' ')}" failed (${error.code ?? error.signal ?? 'unknown'})`)) : done(stdout)),
    )
  })
}

/**
 * Starts a `t3` command that keeps running. Its output is dropped: `t3 serve` prints a pairing token.
 * It gets a process group of its own, so that ending the app's (Ctrl+C in a terminal, say) leaves it running.
 * Windows has no such thing, and would open a console window for the shim.
 */
export function startT3(command: ClaudeCommand, args: string[], cwd: string): ChildProcess {
  const { file, args: fileArgs, verbatim } = commandLine(command, args)
  return spawn(file, fileArgs, { env: command.env, cwd, stdio: 'ignore', detached: process.platform !== 'win32', windowsHide: true, windowsVerbatimArguments: verbatim })
}

/** Windows runs a `.cmd` (T3's shim) only through cmd.exe, quoted by hand. */
function commandLine({ path, env }: ClaudeCommand, args: string[]): { file: string; args: string[]; verbatim: boolean } {
  if (process.platform !== 'win32' || !path.toLowerCase().endsWith('.cmd')) return { file: path, args, verbatim: false }
  const line = [path, ...args].map((word) => `"${word}"`).join(' ')
  return { file: env.ComSpec ?? 'cmd.exe', args: ['/d', '/s', '/c', `"${line}"`], verbatim: true }
}

/** Where the T3 app is installed, by its own installer. */
function t3AppFolders(env: NodeJS.ProcessEnv): string[] {
  if (process.platform === 'darwin') return ['/Applications', join(homedir(), 'Applications')]
  if (process.platform !== 'win32') return []
  const local = env.LOCALAPPDATA ?? join(homedir(), 'AppData', 'Local')
  return [join(local, 'Programs'), ...(env.ProgramFiles ? [env.ProgramFiles] : [])]
}

/** Whether a folder holds the T3 app: `T3 Code (Beta).app`, or on Windows a folder with `T3 Code (Beta).exe`. */
async function hasT3App(folders: string[]): Promise<boolean> {
  for (const folder of folders) {
    for (const name of await namesIn(folder)) {
      if (/^T3 Code.*\.app$/.test(name)) return true
      if (process.platform === 'win32' && /t3/i.test(name) && (await namesIn(join(folder, name))).some((file) => /^T3 Code.*\.exe$/i.test(file))) return true
    }
  }
  return false
}

const namesIn = (folder: string): Promise<string[]> => readdir(folder).catch(() => [])
