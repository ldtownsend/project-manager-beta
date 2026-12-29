import { useEffect, useId, useRef, useState, type ReactNode } from 'react'
import {
  CHAT_BACKENDS,
  CHAT_EFFORTS,
  CHAT_MODES,
  WORKSPACE_SETTINGS_FILE,
  type ChatBackendId,
  type ChatDefaults,
  type ChatEffort,
  type ChatMode,
  type ChatModel,
  type NewRepoRequest,
  type PickedRepoFolder,
  type RepoCandidate,
} from '../../../shared/api'
import {
  DATE_FORMATS,
  defaultZoneLabel,
  formatDate,
  isTimeZone,
  knownTimeZones,
  LOCAL_ZONE,
  MAX_ZONE_LABEL,
  resolveZone,
  type ClockPosition,
  type ClockSettings,
  type ClockZone,
  type DateFormat,
} from '../../../shared/clock'
import {
  downloadProgress,
  LOCAL_MODEL_DOWNLOAD_MB,
  localVoicesByAccent,
  TEST_PHRASE,
  voiceLabel,
  type AzureVoice,
  type ReadAloudEngine,
  type ReadAloudSettings,
} from '../../../shared/readAloud'
import { repoWorkItemsConfig } from '../../../shared/workItemsBackend'
import { useClaudeCli } from '../chat/cliStore'
import { MODE_LABELS } from '../chat/modes'
import { ConnectionsList } from './ConnectionsList'
import { NewRepoWizard } from './NewRepoWizard'
import { useAppSettings } from './useAppSettings'
import { useReadAloud } from './useReadAloud'
import { useRepoCandidates } from './useRepoCandidates'
import { useWorkItemsSettings } from './useWorkItemsSettings'

const field = 'border-border bg-background w-full rounded border px-2 py-1 outline-none'
/** A field sized to what it holds, for the Clock section's short controls. */
const shortField = 'border-border bg-background rounded border px-2 py-1 outline-none'
const button = 'border-border hover:bg-muted rounded border px-2 py-0.5'

/**
 * The sections of Settings (Work Item 13, ADR 0002): the app's own per-machine
 * settings, which live in userData and never in a Workspace. Claude Code's
 * settings and the app plugin stay in their files, where Claude and the CLI
 * read them. Each setting is declared once in `declarations.ts` (id, section,
 * title, description; Work Item 158) and has its controls here, one component
 * per setting, which the Settings Tab (`SettingsTab.tsx`, Work Item 157)
 * renders inside one `SettingsSection` per declaration: Calendar accounts
 * (Work Item 49), Browser Tabs (Work Item 35), Links in Notes (Work Item 38)
 * and Read aloud (Work Items 152, 147). Repos (Work Item 135) is the
 * Workspace's own setting, kept in its `.project-manager.json` and never
 * copied here (ADR 0005). A later setting is a declaration and a component.
 */

/** The Repos setting's controls, with its candidates; nothing until they are first read. */
export function ReposSetting() {
  const repos = useRepoCandidates()
  const { settings } = useWorkItemsSettings()
  if (!repos.candidates || !settings) return null
  return <ReposSection {...repos} candidates={repos.candidates} keptInAdo={(name) => repoWorkItemsConfig(settings, name).backend === 'ado'} />
}

/**
 * Which folders of the Workspace are its Repos (Work Item 135). Repos are
 * never inferred: each folder one level down with its own `.git` is offered,
 * and only a checked one is a Repo. The choice is `repos` in the Workspace's
 * `.project-manager.json`, so it follows the home repo to every machine.
 */
function ReposSection({
  candidates,
  check,
  describe,
  pick,
  add,
  remove,
  create,
  notice,
  keptInAdo,
}: {
  candidates: RepoCandidate[]
  /** Whether a Repo's Work Items are mapped to Azure DevOps, a mapping that goes when the Repo does (ADO #569). */
  keptInAdo: (name: string) => boolean
  /** What the last write did to the home repo's AGENTS.md and .gitignore blocks (Work Item 138), when it added one. */
  notice: string | null
  check: (name: string, checked: boolean) => Promise<void>
  describe: (name: string, about: string) => Promise<void>
  pick: () => Promise<PickedRepoFolder | null>
  add: (path: string, name: string) => Promise<void>
  remove: (name: string) => Promise<void>
  create: (request: NewRepoRequest) => Promise<void>
}) {
  const [problem, setProblem] = useState<string | null>(null)
  /** A picked folder whose name is taken, waiting for another name. */
  const [naming, setNaming] = useState<PickedRepoFolder | null>(null)
  /** Whether the New repo… wizard is open (Work Item 207). */
  const [creating, setCreating] = useState(false)
  /** A Repo about to take its Azure DevOps mapping with it, waiting for a yes. */
  const [losing, setLosing] = useState<{ name: string; action: 'Uncheck' | 'Remove' } | null>(null)
  const attempt = (action: Promise<void>) => {
    setProblem(null)
    action.catch((error: unknown) => setProblem(messageOf(error)))
  }
  const goAhead = ({ name, action }: { name: string; action: 'Uncheck' | 'Remove' }) => {
    setLosing(null)
    attempt(action === 'Uncheck' ? check(name, false) : remove(name))
  }
  /** Unchecks or removes a Repo, asking first when that loses a mapping. */
  const drop = (name: string, action: 'Uncheck' | 'Remove') => (keptInAdo(name) ? setLosing({ name, action }) : goAhead({ name, action }))
  const addFolder = () => {
    setProblem(null)
    pick().then(
      (picked) => {
        if (!picked) return
        if (picked.notRepo) {
          setProblem(`${picked.path} has no .git of its own, so it can't be a Repo.`)
          return
        }
        if (picked.nameTaken) setNaming(picked)
        else attempt(add(picked.path, picked.suggestedName))
      },
      (error: unknown) => setProblem(messageOf(error)),
    )
  }
  return (
    <>
      {candidates.length === 0 && <p className="text-muted-foreground">No repos to choose from yet.</p>}
      <ul className="space-y-1">
        {candidates.map((candidate) => (
          <li key={candidate.name} data-repo={candidate.name} className="space-y-1">
            <div className="flex items-center gap-2">
              {/* The note stays outside the label, so the checkbox is named by the Repo alone. */}
              <label className="flex items-center gap-2">
                <input
                  type="checkbox"
                  checked={candidate.checked}
                  onChange={(event) => (event.target.checked ? attempt(check(candidate.name, true)) : drop(candidate.name, 'Uncheck'))}
                />
                <span className={candidate.missing ? 'line-through' : undefined}>{candidate.name}</span>
              </label>
              {candidate.missing && <span className="text-muted-foreground text-xs">{candidate.problem ?? 'not found'}</span>}
              {candidate.added && (
                <button type="button" className="text-muted-foreground ml-auto text-xs underline" onClick={() => drop(candidate.name, 'Remove')}>
                  Remove
                </button>
              )}
            </div>
            {candidate.added && <p className="text-muted-foreground ml-6 truncate text-xs">{candidate.path}</p>}
            {losing?.name === candidate.name && (
              <div role="group" aria-label={`${losing.action} ${candidate.name}?`} className="bg-muted/60 ml-6 space-y-1 rounded px-2 py-1.5">
                <p>
                  {candidate.name} keeps its Work Items in Azure DevOps. If you {losing.action.toLowerCase()} it, its Azure DevOps mapping is removed from{' '}
                  {WORKSPACE_SETTINGS_FILE}.
                </p>
                <div className="flex gap-2">
                  <button type="button" className={button} onClick={() => goAhead(losing)}>
                    {losing.action} {candidate.name}
                  </button>
                  <button type="button" className={button} onClick={() => setLosing(null)}>
                    Cancel
                  </button>
                </div>
              </div>
            )}
            {candidate.checked && !candidate.missing && (
              <AboutField key={candidate.about} name={candidate.name} about={candidate.about} onSave={(about) => attempt(describe(candidate.name, about))} />
            )}
          </li>
        ))}
      </ul>
      {naming ? (
        <NameField
          picked={naming}
          onDone={(name) => {
            setNaming(null)
            if (name !== null) attempt(add(naming.path, name))
          }}
        />
      ) : creating ? (
        <NewRepoWizard create={create} onDone={() => setCreating(false)} />
      ) : (
        <div className="flex gap-2">
          <button type="button" className={button} onClick={addFolder}>
            Add a folder…
          </button>
          <button
            type="button"
            className={button}
            onClick={() => {
              setProblem(null)
              setCreating(true)
            }}
          >
            New repo…
          </button>
        </div>
      )}
      {notice && (
        <p role="status" className="text-muted-foreground">
          {notice}
        </p>
      )}
      {problem && (
        <p role="alert" className="text-destructive">
          {problem}
        </p>
      )}
    </>
  )
}

/** Asks for another name when a picked folder's basename is already in use (Work Item 139). Enter adds, Escape cancels. */
function NameField({ picked, onDone }: { picked: PickedRepoFolder; onDone: (name: string | null) => void }) {
  const [name, setName] = useState(picked.suggestedName)
  return (
    <div className="space-y-1">
      <p className="text-muted-foreground text-xs">
        {picked.suggestedName} is already taken. Name {picked.path} something else:
      </p>
      <div className="flex gap-2">
        <input
          aria-label="Repo name"
          autoFocus
          className={field}
          value={name}
          onChange={(event) => setName(event.target.value)}
          onKeyDown={(event) => {
            if (event.key === 'Enter') onDone(name)
            if (event.key === 'Escape') onDone(null)
          }}
        />
        <button type="button" className={button} onClick={() => onDone(name)}>
          Add
        </button>
        <button type="button" className={button} onClick={() => onDone(null)}>
          Cancel
        </button>
      </div>
    </div>
  )
}

/** A checked Repo's one-line description, for the AGENTS.md pointer line (Work Item 138); saved when the field is left or Enter is pressed. */
function AboutField({ name, about, onSave }: { name: string; about: string; onSave: (about: string) => void }) {
  const [value, setValue] = useState(about)
  useEffect(() => setValue(about), [about])
  const save = () => {
    if (value.trim() !== about) onSave(value)
  }
  return (
    <input
      aria-label={`About ${name}`}
      className={`${field} ml-6 w-auto flex-1 text-xs`}
      placeholder="What it is, in one line"
      value={value}
      onChange={(event) => setValue(event.target.value)}
      onBlur={save}
      onKeyDown={(event) => {
        if (event.key === 'Enter') event.currentTarget.blur()
      }}
    />
  )
}

/** Where a web link clicked in a Note opens (Work Item 38): the system browser, or a Browser Tab. */
export function NoteLinksSection() {
  const { settings, change } = useAppSettings()
  return (
    <label className="flex items-center gap-2">
        <input
          type="checkbox"
          checked={settings.openWebLinksInApp}
          onChange={(event) => change({ openWebLinksInApp: event.target.checked })}
        />
        Open web links in the app
      </label>
  )
}

/** The installed Claude Code, shown here rather than atop every Chat (Work Item 239). Updating it stays in the Terminal. */
export function ClaudeCodeSection() {
  const cli = useClaudeCli()
  if (!cli) return <p className="text-muted-foreground">Looking for Claude Code…</p>
  if (cli.status === 'missing') {
    return (
      <p role="alert">
        Claude Code isn't installed or isn't signed in. Run <code>claude /login</code> in a Terminal.
      </p>
    )
  }
  return (
    <div className="flex flex-col gap-1">
      <p data-claude-version>Claude Code {cli.version}</p>
      {cli.outdated && (
        <p className="text-muted-foreground">
          Older than the {cli.sdkVersion} this app was built for. Run <code>claude update</code> in a Terminal to catch up.
        </p>
      )}
    </div>
  )
}

/** The `value` of the Claude Code's own default model in its list. */
const CLAUDE_DEFAULT_MODEL = 'default'

/**
 * What a new Chat starts with (Work Item 239): its permission mode, model and effort. The models come
 * from Claude Code when the page opens; the effort levels offered are the chosen model's.
 */
export function ChatDefaultsSection() {
  const { settings, change } = useAppSettings()
  const defaults = settings.chatDefaults
  const set = (patch: Partial<ChatDefaults>) => change({ chatDefaults: { ...defaults, ...patch } })
  const [models, setModels] = useState<ChatModel[] | null>(null)
  useEffect(() => {
    let current = true
    window.desktop.chat.defaultModels().then(
      (list) => current && setModels(list),
      () => current && setModels([]),
    )
    return () => {
      current = false
    }
  }, [])

  const list = models ?? []
  // Claude Code's own default stands for "no model chosen", named as Claude Code names it.
  const claudeDefault = list.find((m) => m.value === CLAUDE_DEFAULT_MODEL)
  const choices = list.filter((m) => m.value !== CLAUDE_DEFAULT_MODEL)
  const saved = defaults.model !== undefined && !choices.some((m) => m.value === defaults.model) ? [{ value: defaults.model, displayName: defaults.model, description: '' }] : []
  const levelsOf = (model: string | undefined): readonly ChatEffort[] => {
    if (models === null || models.length === 0) return CHAT_EFFORTS
    return (model === undefined ? claudeDefault : list.find((m) => m.value === model))?.effortLevels ?? []
  }
  const levels = levelsOf(defaults.model)
  const unsupported = levels.length === 0
  const efforts = defaults.effort !== undefined && !levels.includes(defaults.effort) ? [...levels, defaults.effort] : levels

  return (
    <div className="flex flex-col gap-2">
      <label className="flex items-center gap-2">
        <span className="w-24">Mode</span>
        <select aria-label="Default mode" className={shortField} value={defaults.mode} onChange={(event) => set({ mode: event.target.value as ChatMode })}>
          {CHAT_MODES.map((mode) => (
            <option key={mode} value={mode}>
              {MODE_LABELS[mode]}
            </option>
          ))}
        </select>
      </label>
      <label className="flex items-center gap-2">
        <span className="w-24">Model</span>
        <select
          aria-label="Default model"
          className={shortField}
          value={defaults.model ?? ''}
          onChange={(event) => {
            const model = event.target.value === '' ? undefined : event.target.value
            // An effort the new model doesn't take goes back to Claude Code's.
            const keep = defaults.effort !== undefined && levelsOf(model).includes(defaults.effort)
            set({ model, effort: keep ? defaults.effort : undefined })
          }}
        >
          <option value="">{claudeDefault?.displayName ?? 'Claude Code’s default'}</option>
          {[...choices, ...saved].map((m) => (
            <option key={m.value} value={m.value} title={m.description}>
              {m.displayName}
            </option>
          ))}
        </select>
        {models === null && <span className="text-muted-foreground text-xs">Asking Claude Code for its models…</span>}
      </label>
      <label className="flex items-center gap-2" title={unsupported ? 'This model has no effort setting.' : undefined}>
        <span className="w-24">Effort</span>
        <select
          aria-label="Default effort"
          className={shortField}
          value={defaults.effort ?? ''}
          disabled={unsupported && defaults.effort === undefined}
          onChange={(event) => set({ effort: event.target.value === '' ? undefined : (event.target.value as ChatEffort) })}
        >
          <option value="">{unsupported ? 'Not for this model' : 'Claude Code’s default'}</option>
          {efforts.map((level) => (
            <option key={level} value={level}>
              {level}
            </option>
          ))}
        </select>
      </label>
    </div>
  )
}

const CHAT_BACKEND_LABELS: Record<ChatBackendId, string> = { agentSdk: 'Agent SDK', t3: 'T3' }

/** What runs a new Chat (Work Item 263). */
export function ChatBackendSection() {
  const { settings, change } = useAppSettings()
  return (
    <select aria-label="Chat backend" className={`${shortField} self-start`} value={settings.chatBackend} onChange={(event) => change({ chatBackend: event.target.value as ChatBackendId })}>
      {CHAT_BACKENDS.map((id) => (
        <option key={id} value={id}>
          {CHAT_BACKEND_LABELS[id]}
        </option>
      ))}
    </select>
  )
}

/** The title bar clock (Work Item 191): where it shows, seconds, 24-hour or 12-hour time, and the date and its format (Work Item 192). */
export function ClockSection() {
  const { settings, change } = useAppSettings()
  const clock = settings.clock
  const set = (patch: Partial<ClockSettings>) => change({ clock: { ...clock, ...patch } })
  // Read at each render, so the list shows today's date when it is opened.
  const today = new Date()
  return (
    <div className="flex flex-col gap-2">
      <label className="flex items-center gap-2">
        <span className="w-24">Position</span>
        <select aria-label="Clock position" className={shortField} value={clock.position} onChange={(event) => set({ position: event.target.value as ClockPosition })}>
          <option value="left">Left, beside Open anything</option>
          <option value="right">Right, before the gear</option>
          <option value="hidden">Hidden</option>
        </select>
      </label>
      <label className="flex items-center gap-2">
        <span className="w-24">Hours</span>
        <select aria-label="Clock hours" className={shortField} value={clock.hour12 ? '12' : '24'} onChange={(event) => set({ hour12: event.target.value === '12' })}>
          <option value="24">24-hour</option>
          <option value="12">12-hour, AM/PM</option>
        </select>
      </label>
      <label className="flex items-center gap-2">
        <input type="checkbox" checked={clock.seconds} onChange={(event) => set({ seconds: event.target.checked })} />
        Show seconds
      </label>
      {/* The date (Work Item 192): each format shown as today's date in it. */}
      <label className="flex items-center gap-2">
        <input type="checkbox" checked={clock.date} onChange={(event) => set({ date: event.target.checked })} />
        Show date
      </label>
      {clock.date && (
        <label className="flex items-center gap-2">
          <span className="w-24">Date format</span>
          <select
            aria-label="Date format"
            className={shortField}
            value={clock.dateFormat}
            onChange={(event) => set({ dateFormat: event.target.value as DateFormat })}
          >
            {DATE_FORMATS.map((format) => (
              <option key={format} value={format}>
                {formatDate(today, format)}
              </option>
            ))}
          </select>
        </label>
      )}
      <ClockZones zones={clock.zones} onChange={(zones) => set({ zones })} />
    </div>
  )
}

/**
 * The time zones the clock shows side by side (Work Item 193), in order: each
 * with its label, which can be edited, moved up or down, and removed while
 * another is left. One is added by searching the IANA zones.
 */
function ClockZones({ zones, onChange }: { zones: ClockZone[]; onChange: (zones: ClockZone[]) => void }) {
  const listId = useId()
  const [query, setQuery] = useState('')
  const [known] = useState(knownTimeZones)
  const move = (index: number, by: -1 | 1) => {
    const next = [...zones]
    const [entry] = next.splice(index, 1)
    next.splice(index + by, 0, entry!)
    onChange(next)
  }
  const wanted = query.trim()
  const adding = known.find((zone) => zone.toLowerCase() === wanted.toLowerCase()) ?? (isTimeZone(wanted) ? wanted : undefined)
  const add = () => {
    if (!adding || zones.some((entry) => entry.zone === adding)) return
    onChange([...zones, { zone: adding, label: '' }])
    setQuery('')
  }
  return (
    <div role="group" aria-label="Time zones" className="flex flex-col gap-1.5 pt-1">
      <span>Time zones</span>
      <ol className="flex flex-col gap-1">
        {zones.map((entry, index) => {
          const zone = resolveZone(entry.zone)
          const name = entry.zone === LOCAL_ZONE ? `Local (${zone})` : zone
          return (
            <li key={entry.zone} aria-label={name} className="flex items-center gap-2">
              <span className="w-56 truncate" title={name}>
                {name}
              </span>
              <input
                aria-label={`Label for ${name}`}
                className={`${shortField} w-24`}
                maxLength={MAX_ZONE_LABEL}
                placeholder={defaultZoneLabel(zone)}
                value={entry.label}
                onChange={(event) => onChange(zones.map((z, i) => (i === index ? { ...z, label: event.target.value } : z)))}
              />
              <button type="button" className={button} aria-label={`Move ${name} up`} disabled={index === 0} onClick={() => move(index, -1)}>
                ↑
              </button>
              <button type="button" className={button} aria-label={`Move ${name} down`} disabled={index === zones.length - 1} onClick={() => move(index, 1)}>
                ↓
              </button>
              <button
                type="button"
                className={button}
                aria-label={`Remove ${name}`}
                disabled={zones.length === 1}
                onClick={() => onChange(zones.filter((_, i) => i !== index))}
              >
                ×
              </button>
            </li>
          )
        })}
      </ol>
      <div className="flex items-center gap-2">
        <input
          aria-label="Add a time zone"
          className={`${shortField} w-56`}
          list={listId}
          placeholder="Search, e.g. Chicago or UTC"
          value={query}
          onChange={(event) => setQuery(event.target.value)}
          onKeyDown={(event) => {
            if (event.key === 'Enter') add()
          }}
        />
        <datalist id={listId}>
          {known.map((zone) => (
            <option key={zone} value={zone} />
          ))}
        </datalist>
        <button type="button" className={button} disabled={!adding || zones.some((entry) => entry.zone === adding)} onClick={add}>
          Add
        </button>
        {!zones.some((entry) => entry.zone === LOCAL_ZONE) && (
          <button type="button" className={button} onClick={() => onChange([{ zone: LOCAL_ZONE, label: '' }, ...zones])}>
            Add local time
          </button>
        )}
      </div>
    </div>
  )
}

/** Where clearing the Browser Tabs' data is: asking first, under way, done, or failed. */
type Clearing = { state: 'idle' } | { state: 'confirming' } | { state: 'clearing' } | { state: 'cleared' } | { state: 'failed'; error: string }

/** Browser Tabs share one session; Clear browsing data empties it, which signs out of every site (Work Item 35). */
export function BrowserTabsSection() {
  const [clearing, setClearing] = useState<Clearing>({ state: 'idle' })
  const clear = () => {
    setClearing({ state: 'clearing' })
    window.desktop.app.clearBrowsingData().then(
      () => setClearing({ state: 'cleared' }),
      (error: unknown) => setClearing({ state: 'failed', error: error instanceof Error ? error.message : String(error) }),
    )
  }
  return (
    <>
      {clearing.state === 'confirming' ? (
        <div className="space-y-2">
          <p>Clear cookies, site data and cache for every Browser Tab? This signs you out of every site.</p>
          <div className="flex gap-2">
            <button type="button" className={button} onClick={clear}>
              Clear
            </button>
            <button type="button" className={button} onClick={() => setClearing({ state: 'idle' })}>
              Cancel
            </button>
          </div>
        </div>
      ) : (
        <button type="button" className={button} disabled={clearing.state === 'clearing'} onClick={() => setClearing({ state: 'confirming' })}>
          Clear browsing data
        </button>
      )}
      {clearing.state === 'cleared' && <p role="status">Browsing data cleared.</p>}
      {clearing.state === 'failed' && (
        <p role="alert" className="text-destructive">
          {clearing.error}
        </p>
      )}
    </>
  )
}

/** What the Test button is doing: asking the engine, playing its answer, done (with anything the engine had to say about it), or why not. */
type Testing = { state: 'idle' } | { state: 'asking' } | { state: 'playing' } | { state: 'played'; notice?: string } | { state: 'failed'; problem: string }

const messageOf = (error: unknown) => (error instanceof Error ? error.message.replace(/^Error invoking remote method '[^']+': (Error: )?/, '') : String(error))

/**
 * Read aloud's voice (Work Items 152, 147 and 167), from one of two engines.
 * Azure Speech is a Connection: the shared list adds it with a key and its
 * region, re-keys and removes it, and the key never comes back to the page;
 * the voice stays Read aloud's own, chosen beside the Connection. The local
 * voice is a model downloaded to this machine. Reads use Azure Speech when it
 * is connected, unless the user switches; Test tries whichever is in use.
 */
export function ReadAloudSection() {
  const { settings, voices, changed } = useReadAloud()
  const [testing, setTesting] = useState<Testing>({ state: 'idle' })
  const [problem, setProblem] = useState<string | null>(null)
  const playing = useRef<HTMLAudioElement | null>(null)
  useEffect(() => () => playing.current?.pause(), [])
  if (!settings) return null
  const { azure, local, engine } = settings
  const localReady = local.model.state === 'ready'

  /** Asks main for a change to the settings and shows what comes back, or why it didn't happen. */
  const apply = (change: Promise<ReadAloudSettings>) => {
    playing.current?.pause()
    setTesting({ state: 'idle' })
    setProblem(null)
    change.then(changed, (error: unknown) => setProblem(messageOf(error)))
  }
  const test = () => {
    playing.current?.pause()
    setTesting({ state: 'asking' })
    window.desktop.readAloud.speak(TEST_PHRASE).then(
      (speech) => {
        if (speech.status === 'failed') return setTesting({ state: 'failed', problem: speech.problem })
        const url = URL.createObjectURL(new Blob([speech.audio as BlobPart], { type: speech.mimeType }))
        const audio = new Audio(url)
        playing.current = audio
        const done = (next: Testing) => {
          URL.revokeObjectURL(url)
          if (playing.current === audio) setTesting(next)
        }
        audio.addEventListener('ended', () => done({ state: 'played', ...(speech.notice ? { notice: speech.notice } : {}) }))
        audio.addEventListener('error', () => done({ state: 'failed', problem: 'The audio couldn’t be played.' }))
        setTesting({ state: 'playing' })
        audio.play().catch(() => done({ state: 'failed', problem: 'The audio couldn’t be played.' }))
      },
      (error: unknown) => setTesting({ state: 'failed', problem: messageOf(error) }),
    )
  }
  const chooseVoice = (voice: string) => {
    if (!azure) return
    setProblem(null)
    setTesting({ state: 'idle' })
    window.desktop.readAloud.saveAzureVoice(voice).then(
      (saved) => (saved.status === 'saved' ? changed(saved.settings) : setProblem(saved.problems.join(' '))),
      (error: unknown) => setProblem(messageOf(error)),
    )
  }

  return (
    <>
      <div className="space-y-2" data-read-aloud-engine={engine ?? 'none'}>
        {engine === null ? (
          <p>Read aloud isn't set up. Connect Azure Speech or download the local model.</p>
        ) : azure && localReady ? (
          <EngineSwitch engine={engine} onSwitch={(next) => apply(window.desktop.readAloud.useEngine(next))} />
        ) : (
          <p>Reads use {engine === 'azure' ? 'Azure Speech' : 'the local voice'}.</p>
        )}
        {engine !== null && (
          <button type="button" className={button} disabled={testing.state === 'asking'} onClick={test}>
            Test
          </button>
        )}
        {testing.state === 'asking' && <p role="status">Asking {engine === 'local' ? 'the local voice' : 'Azure Speech'}…</p>}
        {testing.state === 'playing' && <p role="status">Playing: “{TEST_PHRASE}”</p>}
        {testing.state === 'played' &&
          (testing.notice ? (
            <p role="status">Played. {testing.notice}</p>
          ) : (
            <p role="status">Played. {engine === 'local' ? 'The local voice' : 'Azure Speech'} works.</p>
          ))}
        {testing.state === 'failed' && (
          <p role="alert" className="text-destructive">
            {testing.problem}
          </p>
        )}
        {problem && (
          <p role="alert" className="text-destructive">
            {problem}
          </p>
        )}
      </div>

      <h4 className="pt-1 font-medium">Azure Speech</h4>
      {/* The Connection (Work Item 167), through the one list; the voice beside it is Read aloud's. */}
      <ConnectionsList feature="readAloud" />
      {azure && (
        <div className="space-y-2" data-azure-speech="connected">
          <VoicePicker voice={azure.voice} voices={voices?.status === 'ok' ? voices.voices : null} onChoose={chooseVoice} />
          {voices?.status === 'failed' && (
            <p role="alert" className="text-destructive">
              {voices.problem}
            </p>
          )}
        </div>
      )}

      <h4 className="pt-1 font-medium">Local voice</h4>
      <LocalVoiceBlock local={local} apply={apply} />
    </>
  )
}

/** Which engine reads use, when both can speak. */
function EngineSwitch({ engine, onSwitch }: { engine: ReadAloudEngine; onSwitch: (engine: ReadAloudEngine) => void }) {
  const name = useId()
  return (
    <div role="radiogroup" aria-label="Reads use" className="flex flex-wrap items-center gap-3">
      <span>Reads use</span>
      {(['azure', 'local'] as const).map((each) => (
        <label key={each} className="flex items-center gap-1">
          <input type="radio" name={name} checked={engine === each} onChange={() => onSwitch(each)} />
          {each === 'azure' ? 'Azure Speech' : 'The local voice'}
        </label>
      ))}
    </div>
  )
}

/**
 * The local voice's model (Work Item 147): downloading it, with how far it
 * has got, choosing among its voices once it is there, and removing it.
 */
function LocalVoiceBlock({ local, apply }: { local: ReadAloudSettings['local']; apply: (change: Promise<ReadAloudSettings>) => void }) {
  const id = useId()
  const { model } = local
  const download = (
    <button type="button" className={button} onClick={() => apply(window.desktop.readAloud.downloadModel())}>
      Download local model ({LOCAL_MODEL_DOWNLOAD_MB} MB)
    </button>
  )
  if (model.state === 'downloading' || model.state === 'unpacking') {
    return (
      <div className="space-y-2" data-local-model={model.state}>
        {model.state === 'downloading' ? (
          <>
            <p role="status">Downloading the local model: {downloadProgress(model.received, model.total)}</p>
            <progress aria-label="Download progress" className="w-full" max={model.total ?? undefined} value={model.total ? model.received : undefined} />
          </>
        ) : (
          <p role="status">Unpacking the local model…</p>
        )}
        <button type="button" className={button} onClick={() => apply(window.desktop.readAloud.cancelDownload())}>
          Cancel download
        </button>
      </div>
    )
  }
  if (model.state === 'ready') {
    return (
      <div className="space-y-2" data-local-model="ready">
        <p>The local model is downloaded.</p>
        <div className="flex items-center gap-2">
          <label htmlFor={id} className="whitespace-nowrap">
            Local voice
          </label>
          <select id={id} className={field} value={local.voice} onChange={(event) => apply(window.desktop.readAloud.saveLocalVoice(event.target.value))}>
            {localVoicesByAccent().map(([accent, members]) => (
              <optgroup key={accent} label={accent}>
                {members.map((member) => (
                  <option key={member.name} value={member.name}>
                    {member.displayName} ({member.gender})
                  </option>
                ))}
              </optgroup>
            ))}
          </select>
        </div>
        <button type="button" className={button} onClick={() => apply(window.desktop.readAloud.removeModel())}>
          Remove model
        </button>
      </div>
    )
  }
  return (
    <div className="space-y-2" data-local-model={model.state}>
      <p>The local voice runs on this machine with no network, once its model is downloaded.</p>
      {model.state === 'failed' && (
        <p role="alert" className="text-destructive">
          {model.problem}
        </p>
      )}
      {download}
    </div>
  )
}

/** The voice, from Azure's English voices grouped by country; until they arrive, the chosen one alone. */
function VoicePicker({ voice, voices, onChoose }: { voice: string; voices: AzureVoice[] | null; onChoose: (voice: string) => void }) {
  const id = useId()
  const groups = new Map<string, AzureVoice[]>()
  for (const candidate of voices ?? []) groups.set(candidate.localeName, [...(groups.get(candidate.localeName) ?? []), candidate])
  const listed = voices?.some((candidate) => candidate.name === voice) ?? false
  return (
    <div className="flex items-center gap-2">
      <label htmlFor={id}>Voice</label>
      <select id={id} className={field} value={voice} disabled={!voices} onChange={(event) => onChoose(event.target.value)}>
        {!listed && <option value={voice}>{voice}</option>}
        {[...groups].map(([localeName, members]) => (
          <optgroup key={localeName} label={localeName}>
            {members.map((member) => (
              <option key={member.name} value={member.name}>
                {voiceLabel(member)}
              </option>
            ))}
          </optgroup>
        ))}
      </select>
    </div>
  )
}

/** One setting on a Settings page: a region named by its heading and described by one line under it, from its declaration. */
export function SettingsSection({
  title,
  description,
  highlighted = false,
  children,
}: {
  title: string
  description: string
  /** A Settings search match (Work Item 159): marked with a bar down its left edge. */
  highlighted?: boolean
  children: ReactNode
}) {
  const id = useId()
  return (
    <section
      aria-labelledby={`${id}-title`}
      aria-describedby={`${id}-description`}
      data-search-match={highlighted || undefined}
      className={`space-y-2 ${highlighted ? 'border-foreground/40 -ml-3 border-l-2 pl-2.5' : ''}`}
    >
      <h3 id={`${id}-title`} className="text-sm font-semibold">
        {title}
      </h3>
      <p id={`${id}-description`} className="text-muted-foreground">
        {description}
      </p>
      {children}
    </section>
  )
}
