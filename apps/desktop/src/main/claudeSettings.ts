import type { PermissionRuleValue, PermissionUpdate } from '@anthropic-ai/claude-agent-sdk'
import { execFile } from 'node:child_process'
import { mkdir, readFile, rename, writeFile } from 'node:fs/promises'
import { homedir } from 'node:os'
import { basename, dirname, isAbsolute, join } from 'node:path'

/**
 * A permission rule as Claude Code writes it in a settings file: `Bash(npm test:*)`,
 * or just `WebFetch`. Parentheses and backslashes inside the content are escaped
 * with a backslash, as the CLI does, so the CLI reads the rule back unchanged.
 */
export function permissionRuleText(rule: PermissionRuleValue): string {
  if (!rule.ruleContent) return rule.toolName
  return `${rule.toolName}(${rule.ruleContent.replace(/[\\()]/g, (c) => `\\${c}`)})`
}

interface Settings {
  permissions?: {
    allow?: string[]
    deny?: string[]
    ask?: string[]
    additionalDirectories?: string[]
    [key: string]: unknown
  }
  [key: string]: unknown
}

type LastingUpdate = Extract<PermissionUpdate, { type: 'addRules' | 'addDirectories' }>

/** Settings updates a settings file keeps: rules, and directories Claude may use. */
export function isLasting(update: PermissionUpdate): update is LastingUpdate {
  return update.type === 'addRules' || update.type === 'addDirectories'
}

/** The line the CLI adds to the global git excludes file so local settings stay out of every commit. */
export const LOCAL_SETTINGS_IGNORE_RULE = '**/.claude/settings.local.json'

// One write at a time, so two approvals at once can't lose each other's rule.
let writing: Promise<unknown> = Promise.resolve()

/**
 * Saves "Always allow" answers where Claude Code itself would: each rule or directory
 * goes to the settings file its suggestion names (`localSettings` →
 * `.claude/settings.local.json` in the folder localSettingsRoot gives, `projectSettings` →
 * `<Workspace>/.claude/settings.json`,
 * `userSettings` → `settings.json` in CLAUDE_CONFIG_DIR or `~/.claude`), in the same
 * format, keeping everything else in the file. Session-only updates aren't saved.
 * Both the Chat and the Terminal read these files.
 *
 * After writing the local file in a git repository that doesn't already ignore it,
 * adds LOCAL_SETTINGS_IGNORE_RULE to the global git excludes file, as the CLI does,
 * so per-machine answers never show up in git and nothing else lands in the Workspace.
 */
export function saveLastingPermissions(
  workspaceRoot: string,
  updates: PermissionUpdate[],
  env: NodeJS.ProcessEnv = process.env,
): Promise<void> {
  const next = writing.then(async () => {
    const lasting = updates.filter(isLasting)
    const localRoot = lasting.some((update) => update.destination === 'localSettings') ? await localSettingsRoot(workspaceRoot, env) : workspaceRoot
    const byFile = new Map<string, LastingUpdate[]>()
    for (const update of lasting) {
      const file = settingsFile(workspaceRoot, localRoot, update.destination, env)
      if (file) byFile.set(file, [...(byFile.get(file) ?? []), update])
    }
    for (const [file, fileUpdates] of byFile) await addToSettingsFile(file, fileUpdates)
    if (byFile.has(settingsFile(workspaceRoot, localRoot, 'localSettings', env)!)) await keepOutOfGit(localRoot, env)
  })
  writing = next.catch(() => {})
  return next
}

/**
 * The folder whose `.claude/settings.local.json` the CLI reads and writes, as Claude Code 2.1
 * does: the root of the repository's main checkout when the Workspace is in a git repository
 * (a subfolder, or a linked worktree, still resolve to it), otherwise the Workspace itself.
 * The shared `.claude/settings.json` stays in the Workspace either way.
 */
async function localSettingsRoot(workspaceRoot: string, env: NodeJS.ProcessEnv): Promise<string> {
  const common = await git(workspaceRoot, env, ['rev-parse', '--path-format=absolute', '--git-common-dir'])
  if (common.code !== 0) return workspaceRoot // not a repository, or no git
  const commonDir = common.stdout.trim()
  if (basename(commonDir) === '.git') return dirname(commonDir)
  // A submodule or a repository with a separate git dir: its own working tree.
  const top = await git(workspaceRoot, env, ['rev-parse', '--show-toplevel'])
  return top.code === 0 && top.stdout.trim() ? top.stdout.trim() : workspaceRoot
}

function settingsFile(
  workspaceRoot: string,
  localRoot: string,
  destination: PermissionUpdate['destination'],
  env: NodeJS.ProcessEnv,
): string | null {
  switch (destination) {
    case 'localSettings':
      return join(localRoot, '.claude', 'settings.local.json')
    case 'projectSettings':
      return join(workspaceRoot, '.claude', 'settings.json')
    case 'userSettings':
      return join(env.CLAUDE_CONFIG_DIR || join(homeOf(env), '.claude'), 'settings.json')
    default:
      return null // session, cliArg: this Session only
  }
}

async function addToSettingsFile(file: string, lasting: LastingUpdate[]): Promise<void> {
  const settings = await readSettings(file)
  const permissions = { ...settings.permissions }
  const add = (list: 'allow' | 'deny' | 'ask' | 'additionalDirectories', values: string[]) => {
    const current = permissions[list] ?? []
    permissions[list] = [...current, ...values.filter((v, i) => !current.includes(v) && values.indexOf(v) === i)]
  }
  for (const update of lasting) {
    if (update.type === 'addRules') add(update.behavior, update.rules.map(permissionRuleText))
    else add('additionalDirectories', update.directories)
  }
  await mkdir(dirname(file), { recursive: true })
  const temp = `${file}.${process.pid}.tmp`
  await writeFile(temp, `${JSON.stringify({ ...settings, permissions }, null, 2)}\n`)
  await rename(temp, file)
}

/**
 * What the CLI does on writing the local file in a repository that doesn't ignore it
 * (https://code.claude.com/docs/en/settings#keep-personal-settings-out-of-a-repository):
 * the global excludes file, not the Workspace's .gitignore, so no change shows up in git.
 */
async function keepOutOfGit(localRoot: string, env: NodeJS.ProcessEnv): Promise<void> {
  // check-ignore exits 0 when ignored, 1 when not, 128 outside a repository (or without git).
  const ignored = await git(localRoot, env, ['check-ignore', '-q', '.claude/settings.local.json'])
  if (ignored.code !== 1) return
  const excludes = await globalExcludesFile(localRoot, env)
  const text = await readFile(excludes, 'utf8').catch(() => '')
  if (text.split(/\r?\n/).includes(LOCAL_SETTINGS_IGNORE_RULE)) return
  await mkdir(dirname(excludes), { recursive: true })
  await writeFile(excludes, `${text}${text && !text.endsWith('\n') ? '\n' : ''}${LOCAL_SETTINGS_IGNORE_RULE}\n`)
}

/** `core.excludesFile` when absolute or `~`-prefixed; otherwise `$XDG_CONFIG_HOME/git/ignore`, or `~/.config/git/ignore`. */
async function globalExcludesFile(cwd: string, env: NodeJS.ProcessEnv): Promise<string> {
  const configured = (await git(cwd, env, ['config', '--global', '--get', 'core.excludesFile'])).stdout.trim()
  if (configured.startsWith('~/')) return join(homeOf(env), configured.slice(2))
  if (configured && isAbsolute(configured)) return configured
  return join(env.XDG_CONFIG_HOME || join(homeOf(env), '.config'), 'git', 'ignore')
}

function homeOf(env: NodeJS.ProcessEnv): string {
  return env.HOME || homedir()
}

function git(cwd: string, env: NodeJS.ProcessEnv, args: string[]): Promise<{ code: number; stdout: string }> {
  return new Promise((resolve) => {
    execFile('git', args, { cwd, env, timeout: 10_000 }, (error, stdout) => {
      resolve({ code: !error ? 0 : typeof error.code === 'number' ? error.code : 128, stdout: String(stdout) })
    })
  })
}

async function readSettings(file: string): Promise<Settings> {
  let text: string
  try {
    text = await readFile(file, 'utf8')
  } catch {
    return {}
  }
  if (!text.trim()) return {}
  // A file that isn't valid JSON is left alone rather than overwritten.
  const parsed: unknown = JSON.parse(text)
  return parsed && typeof parsed === 'object' && !Array.isArray(parsed) ? (parsed as Settings) : {}
}
