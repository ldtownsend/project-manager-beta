import { spawn } from 'node:child_process'
import { access, constants } from 'node:fs/promises'
import { homedir } from 'node:os'
import { delimiter, join, sep } from 'node:path'

/** What Open in VS Code is told when VS Code isn't on this computer. */
export const VS_CODE_MISSING = 'VS Code isn’t installed on this computer. Install it from code.visualstudio.com, then try again.'

/** A `vscode://file/…` URL, which VS Code registers to open a file or folder. */
export function vscodeUrl(full: string): string {
  const posix = full.split(sep).join('/')
  return `vscode://file${encodeURI(posix.startsWith('/') ? posix : `/${posix}`)}`
}

/** What Open in VS Code reaches the machine through; the app's in `electronVSCodeHost`, fakes in tests. */
export interface VSCodeHost {
  /** The `code` command's path, or null when it can't be found. */
  findCode(): Promise<string | null>
  /** Starts `code <fullPath>` and resolves once it has started; rejects when it can't start. */
  runCode(command: string, fullPath: string): Promise<void>
  /** The name of the app that opens `vscode:` URLs, '' when none does. */
  vscodeUrlHandler(): Promise<string>
  openExternal(url: string): Promise<void>
}

/**
 * Open in VS Code (Work Item 214): opens a file or folder (absolute path) in
 * VS Code with `code <path>`, or with its `vscode://file/` URL when the `code`
 * command isn't there or won't start. Rejects with `VS_CODE_MISSING` when
 * neither is, so the window can say so.
 */
export async function openInVSCode(fullPath: string, host: VSCodeHost): Promise<void> {
  const code = await host.findCode()
  if (code) {
    try {
      return await host.runCode(code, fullPath)
    } catch {
      // A `code` left behind by an uninstalled VS Code: try the URL.
    }
  }
  if (!(await host.vscodeUrlHandler())) throw new Error(VS_CODE_MISSING)
  await host.openExternal(vscodeUrl(fullPath))
}

/**
 * Where VS Code puts its `code` command, beyond the PATH. An app started from
 * the Dock or Finder gets a bare PATH, so `code` in /usr/local/bin or
 * Homebrew's folder isn't on it; the app bundle's own copy is there even when
 * "Install 'code' command in PATH" was never run.
 */
export function codeLocations(platform: NodeJS.Platform = process.platform, env: NodeJS.ProcessEnv = process.env, home = homedir()): string[] {
  const bundled = 'Visual Studio Code.app/Contents/Resources/app/bin/code'
  if (platform === 'darwin') return ['/usr/local/bin/code', '/opt/homebrew/bin/code', join('/Applications', bundled), join(home, 'Applications', bundled)]
  if (platform === 'win32') return env.LOCALAPPDATA ? [join(env.LOCALAPPDATA, 'Programs', 'Microsoft VS Code', 'bin', 'code.cmd')] : []
  return ['/usr/bin/code', '/usr/local/bin/code', '/snap/bin/code']
}

/** The `code` command: the first runnable one on the PATH, else in `codeLocations`. */
export async function findCodeCommand(env: NodeJS.ProcessEnv = process.env, locations = codeLocations(process.platform, env)): Promise<string | null> {
  const names = process.platform === 'win32' ? ['code.cmd', 'code.exe'] : ['code']
  const onPath = (env.PATH ?? '').split(delimiter).filter(Boolean).flatMap((folder) => names.map((name) => join(folder, name)))
  for (const candidate of [...onPath, ...locations]) {
    if (await access(candidate, constants.X_OK).then(() => true, () => false)) return candidate
  }
  return null
}

/**
 * Starts `code <fullPath>` on its own, so it outlives the app. The app's
 * Electron variables are left out: `ELECTRON_RUN_AS_NODE` and the like would
 * reach VS Code's own Electron.
 */
export function runCodeCommand(command: string, fullPath: string, env: NodeJS.ProcessEnv = process.env): Promise<void> {
  const childEnv = Object.fromEntries(Object.entries(env).filter(([key]) => !key.startsWith('ELECTRON_')))
  return new Promise((started, failed) => {
    // A .cmd runs only through the shell on Windows, which takes the paths quoted.
    const windows = process.platform === 'win32'
    const child = windows
      ? spawn(`"${command}"`, [`"${fullPath}"`], { detached: true, stdio: 'ignore', env: childEnv, shell: true })
      : spawn(command, [fullPath], { detached: true, stdio: 'ignore', env: childEnv })
    child.once('error', failed)
    child.once('spawn', () => {
      child.unref()
      started()
    })
  })
}
