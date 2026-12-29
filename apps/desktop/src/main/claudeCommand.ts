import { execFile } from 'node:child_process'
import { access, constants } from 'node:fs/promises'
import { join } from 'node:path'

/** How to start the installed `claude`: its path, and the environment to start it with. */
export interface ClaudeCommand {
  path: string
  env: Record<string, string>
}

const LOGIN_SHELL_TIMEOUT_MS = 5000
const MARKER = '__PATH__'

/**
 * Finds the installed `claude` for the Terminal (and later the Chat).
 *
 * An app started from the Dock or Finder gets a bare PATH (`/usr/bin:/bin:…`),
 * not the one the user's shell profile builds, so `claude` in `~/.local/bin` or
 * a Node version manager's folder isn't found. When it isn't on the app's own
 * PATH, ask the user's login shell for its PATH, as VS Code does, and use that.
 *
 * The environment never carries `ANTHROPIC_API_KEY`: Claude must use the
 * subscription login, not bill an API key that happens to be exported (#27).
 */
export function findClaude(appEnv: NodeJS.ProcessEnv): Promise<ClaudeCommand | null> {
  return findCommand('claude', appEnv)
}

/**
 * Finds an installed command (`claude`, or `gh` for a new Repo on GitHub, Work
 * Item 207) on the app's PATH, else on the login shell's, with the environment
 * to start it with: the app's, without `ANTHROPIC_API_KEY`. On Windows the
 * command is a file ending in one of `extensions`.
 */
export async function findCommand(
  command: string,
  appEnv: NodeJS.ProcessEnv,
  { platform = process.platform, extensions = ['.exe', '.cmd'] }: { platform?: NodeJS.Platform; extensions?: readonly string[] } = {},
): Promise<ClaudeCommand | null> {
  const env = withoutApiKey(appEnv)
  const names = platform === 'win32' ? extensions.map((extension) => `${command}${extension}`) : [command]
  const separator = platform === 'win32' ? ';' : ':'
  const own = await findOnPath(names, pathOf(env), separator)
  if (own) return { path: own, env }

  const loginPath = await loginShellPath(env.SHELL)
  if (!loginPath) return null
  const found = await findOnPath(names, loginPath, separator)
  return found ? { path: found, env: { ...env, PATH: loginPath } } : null
}

/**
 * The PATH in a copy of an environment. Windows calls it `Path`, and only
 * `process.env` itself looks names up whatever their case.
 */
function pathOf(env: Record<string, string>): string | undefined {
  return env.PATH ?? Object.entries(env).find(([name]) => name.toUpperCase() === 'PATH')?.[1]
}

export function withoutApiKey(appEnv: NodeJS.ProcessEnv): Record<string, string> {
  const env: Record<string, string> = {}
  for (const [key, value] of Object.entries(appEnv)) {
    if (value !== undefined && key !== 'ANTHROPIC_API_KEY') env[key] = value
  }
  return env
}

async function findOnPath(names: readonly string[], path: string | undefined, separator: string): Promise<string | null> {
  for (const folder of (path ?? '').split(separator).filter(Boolean)) {
    for (const name of names) {
      const candidate = join(folder, name)
      const runnable = await access(candidate, constants.X_OK).then(() => true, () => false)
      if (runnable) return candidate
    }
  }
  return null
}

/** The PATH an interactive login shell builds, or null without a shell (Windows) or when it fails. */
function loginShellPath(shell: string | undefined): Promise<string | null> {
  if (!shell || process.platform === 'win32') return Promise.resolve(null)
  return new Promise((done) => {
    // Markers fence the PATH off from anything the profile prints.
    execFile(
      shell,
      ['-ilc', `printf '${MARKER}%s${MARKER}' "$PATH"`],
      { timeout: LOGIN_SHELL_TIMEOUT_MS, encoding: 'utf8' },
      (_error, stdout) => {
        const match = new RegExp(`${MARKER}(.*)${MARKER}`, 's').exec(stdout ?? '')
        done(match?.[1] || null)
      },
    )
  })
}
