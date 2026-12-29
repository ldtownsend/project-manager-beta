import { relative, resolve, sep } from 'node:path'
import { workspaceFolder } from './fileSystem'
import { repoReach } from './repos'

/**
 * Where a Chat's claude runs: its cwd, and the folders it adds
 * with `--add-dir` (the SDK's `additionalDirectories`).
 */
export interface ClaudeFolder {
  cwd: string
  addDirs: string[]
  /** The Workspace root, which the app plugin's tools and hook take as the Workspace (PROJECT_MANAGER_WORKSPACE) whatever the cwd. */
  root: string
  /** The cwd, Workspace-relative: `''` for the root. */
  folder: string
  /**
   * Deny rules for the unchecked Repo candidates (Work Item 137, ADR 0004):
   * the SDK's `disallowedTools`.
   * Passed for the session only, never written to a settings file.
   */
  deny: string[]
}

/** The file tools a deny rule names: Read also covers Grep and Glob, Edit every built-in edit. */
const DENIED_TOOLS = ['Read', 'Edit', 'Write'] as const

/**
 * The Workspace-relative `folder` as claude's cwd. In a Repo, claude also adds
 * the home repo (the Workspace root), so its `.claude/skills` and agents load
 * there too; up-tree discovery already loads the home CLAUDE.md, so
 * `CLAUDE_CODE_ADDITIONAL_DIRECTORIES_CLAUDE_MD` stays unset (Work Item 63, ADR 0004).
 *
 * Its reach follows the Repos checked in Settings (Work Item 137): a checked
 * Repo outside the Workspace folder is added too, and each unchecked
 * candidate inside it is denied to the file tools, `./<name>/**` from the
 * home cwd, an absolute `//…/<name>/**` (through the home root) from a Repo's.
 */
export async function claudeFolder(root: string, folder: string): Promise<ClaudeFolder> {
  const cwd = await workspaceFolder(root, folder)
  const atHome = cwd === root
  const reach = await repoReach(root)
  const outside = reach.outside.filter((dir) => resolve(dir) !== resolve(cwd))
  const deny = reach.unchecked.flatMap((dir) => {
    const path = atHome ? `./${relative(root, dir).split(sep).join('/')}` : `//${resolve(dir).split(sep).join('/').replace(/^\/+/, '')}`
    return DENIED_TOOLS.map((name) => `${name}(${path}/**)`)
  })
  return { cwd, addDirs: atHome ? outside : [root, ...outside], root, folder, deny }
}

/** What a claude was started with that the checked Repos decide, to tell whether they've changed since. */
export const reachOf = ({ addDirs, deny }: ClaudeFolder): string => JSON.stringify({ addDirs, deny })

/**
 * What the app adds to the plugin's environment for one claude: the Workspace
 * root, since Claude Code tells the plugin only its cwd (CLAUDE_PROJECT_DIR),
 * which in a Repo isn't the Workspace.
 */
export const workspaceEnv = ({ root }: ClaudeFolder): Record<string, string> => ({ PROJECT_MANAGER_WORKSPACE: root })
