import { spawn } from 'node:child_process'
import { access } from 'node:fs/promises'
import { homedir } from 'node:os'
import { posix, win32 } from 'node:path'
import { AzError } from './azErrors'
import { findCommand, withoutApiKey } from './claudeCommand'

/** What one `az` command printed, and how it ended. */
export interface AzRun {
  /** Null when the process was killed: cancelled, or too slow. */
  exitCode: number | null
  stdout: string
  stderr: string
}

export interface AzRunOptions {
  /** Written to the command's stdin, for what mustn't be an argument other processes can read. */
  input?: string
  /** Called with stderr as it arrives, for a command that prompts while it runs (`az login`). */
  onStderr?: (chunk: string) => void
  /** Kills the command. */
  signal?: AbortSignal
  timeoutMs?: number
}

/** Runs `az <args>`; rejects with an `az-missing` AzError when there is no `az`. Faked in tests. */
export interface AzRunner {
  run(args: string[], options?: AzRunOptions): Promise<AzRun>
}

const TIMEOUT_MS = 90_000

/** A command run by the app has nobody to answer a prompt, so az asks none. */
const UNATTENDED = {
  AZURE_EXTENSION_USE_DYNAMIC_INSTALL: 'no',
  AZURE_CORE_LOGIN_EXPERIENCE_V2: 'off',
  AZURE_CORE_NO_COLOR: 'true',
}

/** What to spawn for `az <args>`. */
export interface AzInvocation {
  file: string
  args: string[]
  env: Record<string, string>
}

const exists = (path: string) => access(path).then(() => true, () => false)

/**
 * How to start the `az` found at `azPath` without a shell. On Windows it is
 * `az.cmd`, which only cmd.exe runs, and cmd.exe rewrites `%`, `&`, `<` and
 * quotes, all of which a WIQL query holds. So run what the script runs: the
 * Python beside it, `-I`solated as the script does, and reading and writing UTF-8.
 */
export async function azInvocation(azPath: string, args: string[], platform: NodeJS.Platform, has = exists): Promise<AzInvocation> {
  if (platform !== 'win32' || !/\.(cmd|bat)$/i.test(azPath)) return { file: azPath, args, env: {} }
  // By how the path is written, so the tests can give either kind.
  const paths = azPath.includes('\\') ? win32 : posix
  const folder = paths.dirname(azPath)
  // The installer keeps Python one level up from `wbin\az.cmd`; a pip install, beside `Scripts\az.bat`.
  for (const python of [paths.join(folder, '..', 'python.exe'), paths.join(folder, 'python.exe')]) {
    if (await has(python)) return { file: python, args: ['-X', 'utf8', '-IBm', 'azure.cli', ...args], env: { AZ_INSTALLER: 'MSI' } }
  }
  throw new AzError('other', `Found ${azPath}, but not the Python it runs. Reinstall the Azure CLI: winget install Microsoft.AzureCLI`)
}

/** The installed `az`, found on the app's PATH or the login shell's, as `claude` is. */
export function createAzRunner(appEnv: NodeJS.ProcessEnv, platform: NodeJS.Platform = process.platform): AzRunner {
  /** Kept once found, since finding it can mean starting a login shell; looked for again while missing. */
  let found: { path: string; env: Record<string, string> } | null = null

  async function find() {
    // A pip install on Windows has only `az.bat`.
    found ??= (await findCommand('az', appEnv, { platform, extensions: ['.exe', '.cmd', '.bat'] })) ?? (await installedOnWindows(appEnv, platform))
    if (!found) throw new AzError('az-missing')
    return found
  }

  return {
    async run(args, { input, onStderr, signal, timeoutMs = TIMEOUT_MS } = {}) {
      const az = await find()
      const invocation = await azInvocation(az.path, args, platform)
      return new Promise<AzRun>((done, failed) => {
        const child = spawn(invocation.file, invocation.args, {
          env: { ...az.env, ...invocation.env, ...UNATTENDED },
          // Away from any git repo, whose remote az would read an organization from.
          cwd: homedir(),
          stdio: [input === undefined ? 'ignore' : 'pipe', 'pipe', 'pipe'],
          windowsHide: true,
          signal,
        })
        let stdout = ''
        let stderr = ''
        let timedOut = false
        const timer = setTimeout(() => {
          timedOut = true
          child.kill()
        }, timeoutMs)
        // A command that ends without reading it all closes the pipe: its own output says why.
        child.stdin?.on('error', () => {})
        child.stdin?.end(input)
        child.stdout!.setEncoding('utf8').on('data', (chunk: string) => (stdout += chunk))
        child.stderr!.setEncoding('utf8').on('data', (chunk: string) => {
          stderr += chunk
          onStderr?.(chunk)
        })
        child.on('error', (error: NodeJS.ErrnoException) => {
          // Any other failure to start is said on stderr; a cancellation says nothing.
          if (error.name !== 'AbortError' && error.code !== 'ENOENT') stderr += `ERROR: ${error.message}\n`
          // Uninstalled since it was found.
          if (error.code !== 'ENOENT') return
          found = null
          clearTimeout(timer)
          failed(new AzError('az-missing'))
        })
        child.on('close', (code) => {
          clearTimeout(timer)
          // A hang is the network's: az retries a long while before it says so itself.
          if (timedOut) stderr += `ERROR: ReadTimeout: az didn't answer within ${Math.round(timeoutMs / 1000)} seconds.\n`
          done({ exitCode: code, stdout, stderr })
        })
      })
    },
  }
}

/** Where the Windows installer puts `az`, for one installed while the app runs: its PATH is from before. */
async function installedOnWindows(appEnv: NodeJS.ProcessEnv, platform: NodeJS.Platform) {
  if (platform !== 'win32' || !appEnv.ProgramFiles) return null
  const path = win32.join(appEnv.ProgramFiles, 'Microsoft SDKs', 'Azure', 'CLI2', 'wbin', 'az.cmd')
  return (await exists(path)) ? { path, env: withoutApiKey(appEnv) } : null
}
