import { useId, useState } from 'react'
import { WORKSPACE_SETTINGS_FILE } from '../../../shared/api'
import {
  adoOrgProblem,
  adoOrgUrl,
  repoWorkItemsConfig,
  repoWorkItemsProblem,
  leavesScope,
  effectiveScope,
  resolveRepoWorkItems,
  type AdoDefaults,
  type RepoWorkItemsConfig,
  type WorkItemsSettings,
} from '../../../shared/workItemsBackend'
import { useWorkspaceName } from '../shell/workspaceName'
import { useRepos } from '../shell/repoStore'
import { useAreaPaths, useProjects, type AzList } from './useAzList'
import { useWorkItemsSettings } from './useWorkItemsSettings'

const field = 'border-border bg-background focus-visible:ring-ring w-full rounded border px-2 py-1 outline-none focus-visible:ring-2 disabled:opacity-60'
const button = 'border-border hover:bg-muted rounded border px-2 py-0.5'

type AdoConfig = Extract<RepoWorkItemsConfig, { backend: 'ado' }>

/**
 * A text field saved on Enter or on leaving it, not on each keystroke; Escape
 * puts back what is saved. A value `problemOf` refuses is kept and explained,
 * not saved; a saved one it refuses (a hand edit) is explained too.
 */
function CommitField({
  label,
  value,
  placeholder,
  numeric = false,
  problemOf,
  onCommit,
}: {
  label: string
  value: string
  placeholder: string
  numeric?: boolean
  problemOf: (draft: string) => string | null
  onCommit: (value: string) => void
}) {
  const id = useId()
  const [draft, setDraft] = useState<string | null>(null)
  const [problem, setProblem] = useState<string | null>(null)
  const revert = () => {
    setDraft(null)
    setProblem(null)
  }
  const shown = problem ?? (draft === null && value ? problemOf(value) : null)
  const commit = () => {
    if (draft === null) return
    const next = draft.trim()
    if (next === value) return revert()
    const refused = problemOf(next)
    if (refused) return setProblem(refused)
    revert()
    onCommit(next)
  }
  return (
    <div className="space-y-1">
      <label htmlFor={id} className="block">
        {label}
      </label>
      <input
        id={id}
        type="text"
        inputMode={numeric ? 'numeric' : undefined}
        aria-invalid={shown ? true : undefined}
        aria-describedby={shown ? `${id}-problem` : undefined}
        value={draft ?? value}
        placeholder={placeholder}
        onChange={(event) => {
          setDraft(event.target.value)
          setProblem(null)
        }}
        onBlur={commit}
        onKeyDown={(event) => {
          if (event.key === 'Enter') commit()
          if (event.key === 'Escape') revert()
        }}
        className={`${field} ${shown ? 'border-destructive' : ''}`}
      />
      {shown && (
        <p id={`${id}-problem`} role="alert" className="text-destructive text-xs">
          {shown}
        </p>
      )}
    </div>
  )
}

/**
 * A choice from a list Azure DevOps gives. The saved value stays chosen while
 * the list loads, can't be had, or no longer holds it.
 */
function ListField({
  label,
  value,
  none,
  list,
  missing,
  disabled = false,
  onChoose,
}: {
  label: string
  value: string
  /** The option for no value. */
  none: string
  list: AzList<string>
  /** What to say of a value the list doesn't hold. */
  missing?: string
  disabled?: boolean
  onChoose: (value: string) => void
}) {
  const id = useId()
  const offered = list.items ?? []
  const unlisted = value !== '' && !offered.includes(value)
  const note = unlisted && list.items && missing ? missing : null
  const described = [note && `${id}-missing`, list.problem && `${id}-problem`].filter(Boolean).join(' ')
  return (
    <div className="space-y-1">
      <label htmlFor={id} className="block">
        {label}
      </label>
      <select
        id={id}
        value={value}
        disabled={disabled}
        aria-describedby={described || undefined}
        onChange={(event) => onChoose(event.target.value)}
        className={field}
      >
        <option value="">{none}</option>
        {unlisted && <option value={value}>{value}</option>}
        {offered.map((each) => (
          <option key={each} value={each}>
            {each}
          </option>
        ))}
      </select>
      {note && (
        <p id={`${id}-missing`} className="text-destructive text-xs">
          {note}
        </p>
      )}
      {list.problem && (
        <div className="flex items-start gap-2">
          <p id={`${id}-problem`} role="alert" className="text-destructive text-xs">
            {list.problem}
          </p>
          <button type="button" className={`${button} shrink-0 text-xs`} onClick={list.retry}>
            Try again
          </button>
        </div>
      )}
    </div>
  )
}

const namesOf = (list: AzList<{ name: string }>): AzList<string> => ({ ...list, items: list.items?.map((each) => each.name) ?? null })

function Problem({ problem }: { problem: string | null }) {
  return problem ? (
    <p role="alert" className="text-destructive">
      {problem}
    </p>
  ) : null
}

/** Settings › the Workspace › Work Items (ADO #569): the organization and project Repos use unless they set their own. */
export function AdoDefaultsSetting() {
  const { settings, problem, saveDefaults } = useWorkItemsSettings()
  if (!settings) return null
  return (
    <>
      <AdoDefaultsFields defaults={settings.ado} save={saveDefaults} />
      <Problem problem={problem} />
    </>
  )
}

function AdoDefaultsFields({ defaults, save }: { defaults: AdoDefaults; save: (defaults: AdoDefaults) => void }) {
  const org = defaults.org ? adoOrgUrl(defaults.org) : null
  const projects = namesOf(useProjects(org))
  return (
    <div className="space-y-2">
      <CommitField
        label="Organization URL"
        value={defaults.org ?? ''}
        placeholder="https://dev.azure.com/your-organization"
        problemOf={(next) => (next ? adoOrgProblem(next) : null)}
        // A project belongs to its organization, so another organization starts with none.
        onCommit={(next) => save(next ? { org: next, project: org && adoOrgUrl(next) !== org ? undefined : defaults.project } : {})}
      />
      <ListField
        label="Project"
        value={defaults.project ?? ''}
        none="Choose a project…"
        list={projects}
        missing="The organization has no project of that name."
        disabled={!org}
        onChoose={(project) => save({ org: defaults.org, project: project || undefined })}
      />
    </div>
  )
}

/** Settings › the Workspace › Work Items (ADO #569): for each Repo, Azure DevOps and which of its Work Items, or Local only. */
export function RepoWorkItemsSetting() {
  const repos = [{ name: '' }, ...useRepos()]
  const { settings, problem, saveRepo } = useWorkItemsSettings()
  if (!settings) return null
  return (
    <>
      <ul className="space-y-2">
        {repos.map((repo) => (
          <RepoRow key={repo.name} repo={repo} settings={settings} save={(config) => saveRepo(repo.name, config)} />
        ))}
      </ul>
      <Problem problem={problem} />
      {repos.length > 0 && <p className="text-muted-foreground text-xs">Saved in {WORKSPACE_SETTINGS_FILE}.</p>}
    </>
  )
}

function RepoRow({ repo, settings, save }: { repo: { name: string }; settings: WorkItemsSettings; save: (config: RepoWorkItemsConfig) => void }) {
  const titleId = useId()
  const workspace = useWorkspaceName()
  const config = repoWorkItemsConfig(settings, repo.name)
  const backend = (label: string, value: RepoWorkItemsConfig) => (
    <label className="flex items-center gap-1">
      <input type="radio" name={`${titleId}-backend`} checked={config.backend === value.backend} onChange={() => save(value)} />
      {label}
    </label>
  )
  return (
    <li role="group" aria-labelledby={titleId} data-repo={repo.name} className="border-border space-y-2 rounded border px-3 py-2">
      <div className="flex flex-wrap items-center gap-x-4">
        <span id={titleId} className="mr-auto font-medium">
          {repo.name || workspace}
        </span>
        {backend('Azure DevOps', { backend: 'ado', assignedToMe: false, closedHistoryDays: null })}
        {backend('Local only', { backend: 'local' })}
      </div>
      {config.backend === 'ado' && <AdoRepoFields repo={repo.name} config={config} settings={settings} save={save} />}
    </li>
  )
}

function AdoRepoFields({ repo, config, settings, save }: { repo: string; config: AdoConfig; settings: WorkItemsSettings; save: (config: AdoConfig) => void }) {
  const resolved = resolveRepoWorkItems(settings, repo)
  const ado = resolved.backend === 'ado' ? resolved : null
  // The organization the Repo's pickers ask; null while there is none to ask.
  const org = ado ? adoOrgUrl(ado.org) : null
  const project = ado?.project ?? ''
  const projects = namesOf(useProjects(org))
  const areas = useAreaPaths(org && project ? { org, project } : null)
  // Both lists usually fail for one reason (signed out, offline): it is said once, and retries both.
  const areaList: AzList<string> = {
    ...areas,
    retry: () => {
      projects.retry()
      areas.retry()
    },
  }
  const days = config.closedHistoryDays

  /** Saves new overrides. An area path belongs to its project, so pointing the Repo at another one drops it. */
  const point = (change: { org?: string; project?: string }) => {
    const next: AdoConfig = { ...config, ...change }
    if (leavesScope(effectiveScope(config, settings.ado), effectiveScope(next, settings.ado))) next.areaPath = undefined
    save(next)
  }

  return (
    <div className="grid grid-cols-2 gap-x-3 gap-y-2">
      <CommitField
        label="Organization override"
        value={config.org ?? ''}
        placeholder={settings.ado.org ?? 'Workspace default'}
        problemOf={(next) => (next ? adoOrgProblem(next) : null)}
        // A project belongs to its organization, so another organization starts with no override.
        onCommit={(next) => {
          const same = adoOrgUrl(next || (settings.ado.org ?? '')) === org
          point({ org: next || undefined, project: same ? config.project : undefined })
        }}
      />
      <ListField
        label="Project override"
        value={config.project ?? ''}
        none={settings.ado.project ? `Workspace default (${settings.ado.project})` : 'Workspace default (none)'}
        list={areas.problem ? { ...projects, problem: null } : projects}
        missing="The organization has no project of that name."
        disabled={!org}
        onChoose={(next) => point({ project: next || undefined })}
      />
      <div className="col-span-2">
        <ListField
          label="Area path"
          value={config.areaPath ?? ''}
          none="Choose an area path…"
          list={areaList}
          missing={`${project} has no area path of that name.`}
          disabled={!org || !project}
          onChoose={(next) => save({ ...config, areaPath: next || undefined })}
        />
      </div>
      <CommitField
        label="Closed history (days)"
        value={days === null ? '' : String(days)}
        placeholder="All"
        numeric
        problemOf={(next) => repoWorkItemsProblem({ ...config, closedHistoryDays: next === '' ? null : Number(next) })}
        onCommit={(next) => save({ ...config, closedHistoryDays: next === '' ? null : Number(next) })}
      />
      <label className="flex items-center gap-2 self-end py-1">
        <input type="checkbox" checked={config.assignedToMe} onChange={(event) => save({ ...config, assignedToMe: event.target.checked })} />
        Assigned to me only
      </label>
      {ado?.problem && (
        <p role="status" className="text-destructive col-span-2 text-xs">
          {ado.problem}
        </p>
      )}
    </div>
  )
}
