// Making a new Repo from Settings (Work Item 207): a folder with `git init`, a
// README and a first commit, and on GitHub too when asked (`gh repo create`,
// `origin` set, pushed). GitHub is reached only through the `GitHub` seam, so
// tests fake it and never create a real repo.

import { execFile } from 'node:child_process'
import { mkdir, rm, stat, writeFile } from 'node:fs/promises'
import { dirname, join, resolve } from 'node:path'
import type { GitHubReadiness, NewRepoRequest } from '../shared/api'
import { findCommand } from './claudeCommand'
import { expandPath, takenRepoNames, tildePath, type FindReposOptions, type WorkspaceSettings } from './repos'

/** What New repo… needs from GitHub. `ghCli` is the real one; tests pass a fake. */
export interface GitHub {
  /** Whether `gh` is installed and signed in, and to which account. */
  readiness(): Promise<GitHubReadiness>
  /** Whether `<owner>/<name>` is already a repo on GitHub. */
  exists(owner: string, name: string): Promise<boolean>
  /** Creates `name` on GitHub from the repo in `folder`: sets its `origin` and pushes its commits. */
  create(folder: string, name: string, visibility: 'public' | 'private'): Promise<void>
}

interface RunResult {
  ok: boolean
  stdout: string
  stderr: string
}

const RUN_TIMEOUT_MS = 60_000

function run(file: string, args: string[], options: { cwd?: string; env: NodeJS.ProcessEnv }): Promise<RunResult> {
  return new Promise((done) => {
    execFile(file, args, { ...options, timeout: RUN_TIMEOUT_MS, encoding: 'utf8' }, (error, stdout, stderr) =>
      done({ ok: !error, stdout: String(stdout ?? ''), stderr: String(stderr ?? '') || (error?.message ?? '') }),
    )
  })
}

/** A command's error output as one line for a message. */
const said = (result: RunResult) => result.stderr.trim().split('\n').filter(Boolean).at(-1) ?? 'no reason given'

export const GH_MISSING = "Creating a repo on GitHub needs GitHub's gh command, which isn't installed. Install it (brew install gh) and sign in with gh auth login."
export const GH_SIGNED_OUT = "gh isn't signed in to GitHub. Run gh auth login in a Terminal, then try again."

/** GitHub through the installed `gh`, found on the app's PATH or the login shell's, as `claude` is. */
export function ghCli(appEnv: NodeJS.ProcessEnv): GitHub {
  const gh = async () => {
    const found = await findCommand('gh', appEnv)
    if (!found) throw new Error(GH_MISSING)
    return found
  }
  return {
    async readiness() {
      const found = await findCommand('gh', appEnv)
      if (!found) return { ready: false, problem: GH_MISSING }
      const user = await run(found.path, ['api', 'user', '--jq', '.login'], { env: found.env })
      const account = user.stdout.trim()
      return user.ok && account ? { ready: true, account } : { ready: false, problem: GH_SIGNED_OUT }
    },
    async exists(owner, name) {
      const found = await gh()
      return (await run(found.path, ['repo', 'view', `${owner}/${name}`, '--json', 'name'], { env: found.env })).ok
    },
    async create(folder, name, visibility) {
      const found = await gh()
      const args = ['repo', 'create', name, `--${visibility}`, '--source', folder, '--remote', 'origin', '--push']
      const result = await run(found.path, args, { cwd: folder, env: found.env })
      if (!result.ok) throw new Error(`GitHub didn't create ${name}: ${said(result)}`)
    },
  }
}

/**
 * Where a new Repo goes unless another folder is chosen: beside the other
 * Repos. That is the folder most added Repos sit in, or the Workspace root,
 * where the found ones are, when none is added. With `~` for the home folder.
 */
export function defaultNewRepoLocation(root: string, settings: WorkspaceSettings): string {
  const counts = new Map<string, number>()
  for (const folder of settings.folders) counts.set(dirname(folder.folder), (counts.get(dirname(folder.folder)) ?? 0) + 1)
  let best = root
  let most = 0
  for (const [parent, count] of counts) {
    if (count > most) [best, most] = [parent, count]
  }
  return tildePath(best)
}

/** A new Repo made on disk: its name, folder, and the path `folders` gives it; `atRoot` when it sits one level below the Workspace, where it is found without a `folders` entry. */
export interface MadeRepo {
  name: string
  folder: string
  path: string
  atRoot: boolean
}

/** GitHub's rule for a repo name, which New repo… uses for a GitHub repo's folder too, so the two match. */
const GITHUB_NAME = /^[A-Za-z0-9._-]+$/

export interface NewRepoOptions extends FindReposOptions {
  github: GitHub
  /** The environment `git` runs in. */
  env: NodeJS.ProcessEnv
}

/** Refuses a request that can't be made, before anything is created: a bad name, a missing location, or a name taken. */
async function checkRequest(root: string, request: NewRepoRequest, options: NewRepoOptions) {
  const name = request.name.trim()
  if (!name || /[/\\]/.test(name) || name.startsWith('.') || name === 'node_modules') {
    throw new Error(`"${request.name}" can't name a Repo: one plain folder name, not starting with a dot.`)
  }
  if (request.github && !GITHUB_NAME.test(name)) {
    throw new Error(`"${name}" can't name a GitHub repo: use letters, digits, ".", "-" and "_" only.`)
  }
  const given = request.location.trim()
  const location = given ? expandPath(given, root) : ''
  if (!location || !(await stat(location).then((s) => s.isDirectory(), () => false))) {
    throw new Error(`${given || 'The location'} isn't a folder. Choose where the new repo goes.`)
  }
  const folder = join(location, name)
  if (await stat(folder).then(() => true, () => false)) {
    throw new Error(`There's already a folder named ${name} in ${tildePath(location)}. Choose another name.`)
  }
  if ((await takenRepoNames(root, options)).has(name)) {
    throw new Error(`${name} is already a folder in the Workspace or an added folder. Choose another name.`)
  }
  let account: string | null = null
  if (request.github) {
    const readiness = await options.github.readiness()
    if (!readiness.ready) throw new Error(readiness.problem)
    account = readiness.account
    if (await options.github.exists(account, name)) throw new Error(`${account}/${name} already exists on GitHub. Choose another name.`)
  }
  return { name, location, folder, account }
}

/**
 * Makes a new Repo on disk (Work Item 207): the folder, `git init`, a
 * README.md and a first commit, then the GitHub repo when asked. Refuses,
 * creating nothing, when the name is taken on disk, among the Repos or on
 * GitHub. A failure after the folder is made removes it again, so a retry
 * starts clean. Adding it to `.project-manager.json` is the caller's.
 */
export async function makeNewRepo(root: string, request: NewRepoRequest, options: NewRepoOptions): Promise<MadeRepo> {
  const { name, location, folder } = await checkRequest(root, request, options)
  const git = async (...args: string[]) => {
    const result = await run('git', args, { cwd: folder, env: options.env })
    if (!result.ok) throw new Error(`git ${args[0]} failed in ${tildePath(folder)}: ${said(result)}`)
  }
  await mkdir(folder)
  try {
    await git('init')
    await writeFile(join(folder, 'README.md'), `# ${name}\n`)
    await git('add', 'README.md')
    await git('commit', '-m', 'First commit')
    if (request.github) await options.github.create(folder, name, request.github.visibility)
  } catch (error) {
    await rm(folder, { recursive: true, force: true })
    throw error
  }
  return { name, folder, path: tildePath(folder), atRoot: resolve(location) === resolve(root) }
}
