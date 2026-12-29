// The app plugin's command for an Azure DevOps Work Item's long fields, which
// `az boards` would store as HTML (adoWorkItem.mjs writes them). The Work Item
// skill has Claude run it in any Workspace. It takes the organization, project
// and area path from the Workspace's `.project-manager.json`, as the app does,
// for the Repo it is run in, unless flags give them.

import { access } from 'node:fs/promises'
import { dirname, join } from 'node:path'
import { findRepos, inMainCheckout, readWorkItemsSettings } from '../main/repos'
import { WORKSPACE_SETTINGS_FILE } from '../shared/api'
import { resolveRepoWorkItems } from '../shared/workItemsBackend'
import { main, type Scope } from './adoWorkItem.mjs'
import { repoAt, workspaceRoot } from './pluginProcess'

const USAGE = `--org, --project and (on create) --area come from the Workspace's ${WORKSPACE_SETTINGS_FILE}, for the Repo of the folder you run in.
--repo <name> picks another Repo there (--repo "" is the home repo).`

/**
 * The Workspace the app named, else the nearest folder with a settings file
 * here or above; in a git worktree, above its main checkout first, which is
 * where a worktree outside the Workspace belongs. Null when there is none.
 */
async function findWorkspace(): Promise<string | null> {
  if (process.env.PROJECT_MANAGER_WORKSPACE) return workspaceRoot()
  const main = await inMainCheckout(process.cwd())
  for (const place of main ? [main, process.cwd()] : [process.cwd()]) {
    for (let folder = place; ; folder = dirname(folder)) {
      if (await access(join(folder, WORKSPACE_SETTINGS_FILE)).then(() => true, () => false)) return folder
      if (folder === dirname(folder)) break
    }
  }
  return null
}

const listed = (flags: string[]) => flags.map((flag) => `--${flag}`).join(', ').replace(/, ([^,]*)$/, ' and $1')

/** What the Workspace says for the Repo, with the flags given laid over it. */
async function fromWorkspace(needed: (keyof Scope)[], flags: Partial<Record<string, string>>): Promise<Partial<Scope>> {
  const missing = listed(needed.filter((key) => flags[key] === undefined))
  const root = await findWorkspace()
  if (!root) throw new Error(`There is no Workspace (${WORKSPACE_SETTINGS_FILE}) here: give ${missing}.`)
  const repos = await findRepos(root)
  const repo = flags.repo ?? (await repoAt(root, repos, process.cwd()))
  const otherwise = `name a Repo with --repo (--repo "" for the home repo), or give ${missing}.`
  if (repo === null) throw new Error(`This folder is in none of the Workspace’s Repos: ${otherwise}`)
  if (typeof repo !== 'string') throw new Error(`${repo.unchecked} isn’t a Repo checked in this Workspace, so it isn’t filed in the home repo either: check it in Settings, ${otherwise}`)
  if (repo && !repos.some((found) => found.path === repo)) throw new Error(`${repo} is not a Repo in this Workspace.`)

  const target = repo || 'The home repo'
  const config = resolveRepoWorkItems(await readWorkItemsSettings(root), repo)
  if (config.backend === 'local') {
    throw new Error(`${target} keeps its Work Items in Local storage, not Azure DevOps: use create_work_item or update_work_item instead.`)
  }
  const found = { org: flags.org ?? config.org, project: flags.project ?? config.project, area: flags.area ?? config.areaPath ?? undefined }
  if (needed.some((key) => !found[key])) {
    throw new Error(`${target}’s Work Item settings are incomplete. ${config.problem} Fix them in Board Settings, or give ${missing}.`)
  }
  return found
}

async function scope(command: 'create' | 'update', flags: Partial<Record<string, string>>): Promise<Scope> {
  const needed: (keyof Scope)[] = command === 'create' ? ['org', 'project', 'area'] : ['org', 'project']
  const given = needed.every((key) => flags[key] !== undefined) ? flags : await fromWorkspace(needed, flags)
  return { org: given.org!, project: given.project!, area: given.area }
}

try {
  console.log(await main(process.argv.slice(2), { scope, name: 'ado-work-item.mjs', usage: USAGE, flags: ['repo'] }))
} catch (error) {
  console.error(error instanceof Error ? error.message : String(error))
  process.exitCode = 1
}
