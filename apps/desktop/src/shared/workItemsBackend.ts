// Where each Repo's Work Items live, as the Workspace's `.project-manager.json`
// says (ADR 0011; docs/specs/ado-work-items-backend.md, section 1): the typed
// config, and the resolver Board Settings, sync and the views share. Pure, so
// the main process and the renderer run the same code. Nothing per-machine (the
// `az` login, the database) is ever part of it.

import type { AdoScope } from './ado'
import { adoOrgProblem, adoOrgUrl } from './adoOrg.mjs'
import { repoName } from './repoName'

export { adoOrgProblem, adoOrgUrl }

/** `ado`: Azure DevOps, cached and synced; `local`: this machine's database only. */
export type WorkItemsBackend = 'ado' | 'local'

/** The Workspace's default organization and project, the file's `ado` key; one not set is absent. */
export type AdoDefaults = Partial<AdoScope>

/** Which of an area path's Work Items are pulled. */
export interface AdoFilters {
  /** Only those assigned to the signed-in user. */
  assignedToMe: boolean
  /** How many days back closed ones are pulled; null for all of them. */
  closedHistoryDays: number | null
}

/** A Repo's `workItems` block in its `repos` entry, as written. */
export type RepoWorkItemsConfig =
  | { backend: 'local' }
  | ({
      backend: 'ado'
      areaPath?: string
      /** Overrides the Workspace's default, as `project` does. */
      org?: string
      project?: string
    } & AdoFilters)

/** What `.project-manager.json` says about Work Items' backends. */
export interface WorkItemsSettings {
  ado: AdoDefaults
  /** By Repo name; a Repo with no `workItems` block is absent. */
  repos: Record<string, RepoWorkItemsConfig>
}

/** Where one Repo's Work Items live, the Workspace's defaults applied. */
export type RepoWorkItems =
  | { backend: 'local' }
  | {
      backend: 'ado'
      /** `''` when neither the Repo nor the Workspace sets one. */
      org: string
      project: string
      /** Null when the Repo has chosen none, which `problem` then says. */
      areaPath: string | null
      filters: AdoFilters
      /** Why it can't sync until the config is fixed; null when it can. */
      problem: string | null
    }

const objectOf = (value: unknown): Record<string, unknown> =>
  value && typeof value === 'object' && !Array.isArray(value) ? (value as Record<string, unknown>) : {}

const textOf = (value: unknown): string | undefined => (typeof value === 'string' ? value.trim() || undefined : undefined)

const daysOf = (value: unknown): number | null => (Number.isSafeInteger(value) && (value as number) >= 0 ? (value as number) : null)

/** An object holding only the keys that have a value. */
const present = <T extends object>(values: T): T => Object.fromEntries(Object.entries(values).filter(([, value]) => value !== undefined)) as T

/** A `workItems` block as config, blank and bad values dropped; null when it names no backend. */
export function repoConfigOf(value: unknown): RepoWorkItemsConfig | null {
  const block = objectOf(value)
  if (block.backend === 'local') return { backend: 'local' }
  if (block.backend !== 'ado') return null
  return present<RepoWorkItemsConfig>({
    backend: 'ado',
    areaPath: textOf(block.areaPath),
    org: textOf(block.org),
    project: textOf(block.project),
    assignedToMe: block.assignedToMe === true,
    closedHistoryDays: daysOf(block.closedHistoryDays),
  })
}

/** A parsed `ado` key as the Workspace's defaults, blank and bad values dropped. */
export function adoDefaultsOf(value: unknown): AdoDefaults {
  const ado = objectOf(value)
  return present({ org: textOf(ado.org), project: textOf(ado.project) })
}

/** Why Settings can't save these defaults, or null when it can. */
export const adoDefaultsProblem = ({ org }: AdoDefaults): string | null => (org?.trim() ? adoOrgProblem(org.trim()) : null)

/** Why Settings can't save this block, or null when it can. */
export function repoWorkItemsProblem(config: RepoWorkItemsConfig): string | null {
  if (config.backend === 'local') return null
  if (config.backend !== 'ado') return 'A Repo’s Work Items are kept in Azure DevOps or locally.'
  const { closedHistoryDays } = config
  if (closedHistoryDays !== null && daysOf(closedHistoryDays) === null) return 'Closed history is a whole number of days, 0 or more, or empty for all of it.'
  return adoDefaultsProblem(config)
}

/** The backends in a parsed `.project-manager.json`: each value on its own, so one bad value doesn't lose the others. */
export function workItemsSettingsOf(parsed: unknown): WorkItemsSettings {
  const file = objectOf(parsed)
  const repos = new Map<string, RepoWorkItemsConfig | null>()
  repos.set('', repoConfigOf(file.workItems))
  for (const entry of Array.isArray(file.repos) ? file.repos : []) {
    // As for the Repos themselves: the same names count, and the first entry of one is the one.
    const name = repoName(typeof entry === 'string' ? entry : objectOf(entry).name)
    if (name && !repos.has(name)) repos.set(name, repoConfigOf(objectOf(entry).workItems))
  }
  return {
    ado: adoDefaultsOf(file.ado),
    repos: Object.fromEntries([...repos].filter((found): found is [string, RepoWorkItemsConfig] => found[1] !== null)),
  }
}

/** The block of the Repo called `repo`; Local until the file says otherwise. */
export const repoWorkItemsConfig = (settings: WorkItemsSettings, repo: string): RepoWorkItemsConfig =>
  Object.hasOwn(settings.repos, repo) ? settings.repos[repo]! : { backend: 'local' }

/** The organization and project a Repo with these overrides works in, the Workspace's defaults applied. */
export const effectiveScope = (overrides: AdoDefaults, defaults: AdoDefaults): AdoDefaults =>
  present({ org: overrides.org ?? defaults.org, project: overrides.project ?? defaults.project })

/** Azure DevOps reads organization and project names whatever their case, and a URL with or without its last slash. */
const orgKey = (org: string) => (adoOrgUrl(org) ?? org).toLowerCase()
const sameName = (a: string, b: string) => a.toLowerCase() === b.toLowerCase()

/**
 * Whether going from one scope to another leaves the organization or project an
 * area path was chosen in. Setting one that wasn't set before leaves nothing.
 */
export const leavesScope = (from: AdoDefaults, to: AdoDefaults): boolean =>
  (from.org !== undefined && (to.org === undefined || orgKey(from.org) !== orgKey(to.org))) ||
  (from.project !== undefined && (to.project === undefined || !sameName(from.project, to.project)))

/**
 * `settings` with other Workspace defaults. A Repo whose organization or project
 * that changes loses its area path, which belonged to the old one; a Repo whose
 * own overrides keep it where it was is left alone.
 */
export function withAdoDefaultsChanged(settings: WorkItemsSettings, ado: AdoDefaults): WorkItemsSettings {
  const repos = Object.entries(settings.repos).map(([name, config]): [string, RepoWorkItemsConfig] => {
    if (config.backend !== 'ado' || !leavesScope(effectiveScope(config, settings.ado), effectiveScope(config, ado))) return [name, config]
    const { areaPath: _, ...rest } = config
    return [name, rest]
  })
  return { ado, repos: Object.fromEntries(repos) }
}

/** Why a Repo in `project` can't pull from `areaPath`, whose first part is the project it belongs to. */
function areaPathProblem(areaPath: string | undefined, project: string): string | null {
  if (!areaPath) return 'Choose an area path.'
  return sameName(areaPath.split('\\')[0]!, project) ? null : `The area path “${areaPath}” isn’t in the ${project} project.`
}

/**
 * Where the Work Items of the Repo called `repo` live. A Repo is Local until
 * the file chooses Azure DevOps for it, so nothing is ever pushed unasked;
 * the home repo (`''`) uses the top-level `workItems` block.
 */
export function resolveRepoWorkItems(settings: WorkItemsSettings, repo: string): RepoWorkItems {
  const config = repoWorkItemsConfig(settings, repo)
  if (config.backend === 'local') return { backend: 'local' }
  const { org = '', project = '' } = effectiveScope(config, settings.ado)
  return {
    backend: 'ado',
    org: adoOrgUrl(org) ?? org,
    project,
    areaPath: config.areaPath ?? null,
    filters: { assignedToMe: config.assignedToMe, closedHistoryDays: config.closedHistoryDays },
    problem: !org
      ? 'No Azure DevOps organization is set.'
      : (adoOrgProblem(org) ?? (project ? areaPathProblem(config.areaPath, project) : 'No Azure DevOps project is set.')),
  }
}
