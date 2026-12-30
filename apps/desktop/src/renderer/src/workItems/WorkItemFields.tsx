import type { EditFrontMatter, EditorBody, FileProperty } from '@pm/editor-ui/editor'
import { createContext, use, useState, type ReactNode } from 'react'
import {
  DEFAULT_QUEUE,
  fieldDefinitionsFor,
  hasStoryPoints,
  isTag,
  parentChoices,
  pickerState,
  formatTimeSpent,
  parseTimeSpent,
  PRIORITIES,
  QUEUES,
  setFrontMatterFields,
  stateBlock,
  statesFor,
  WORK_ITEM_TYPES,
  workItemRepoOf,
  type Queue,
  type WorkItemType,
} from '../../../shared/workItems'
import { useRepos } from '../shell/repoStore'
import { repoName } from './repos'
import { useWorkspaceName } from '../shell/workspaceName'
import { useStateSources, useWorkItems, workItemLabel } from './useWorkItems'
import { CustomFields } from './CustomFields'
import { isCustomFieldKey } from '../../../shared/tabCustomFields'

/** The frontmatter keys the pickers edit, in place of the properties panel's plain rows. */
export const WORK_ITEM_FIELD_KEYS = ['state', 'queue', 'priority', 'parent', 'storyPoints', 'timeSpent', 'tags'] as const

/** Whether the panel edits a key with its own controls: a picker's, or a dotted Custom field's (ADO #697). */
export const isWorkItemFieldKey = (key: string): boolean => (WORK_ITEM_FIELD_KEYS as readonly string[]).includes(key) || isCustomFieldKey(key)

/** The path of the Work Item whose fields are shown, so its Parent picker offers only its own Repo's Work Items. */
export const WorkItemPathContext = createContext<string | null>(null)

const control = 'border-border bg-background h-7 rounded border px-2 text-[12px] outline-none'

/**
 * A Work Item's State, Queue, priority, Parent, story points and tags as pickers
 * that offer only what the Work Item check accepts (Work Item 14). Each
 * change sets just its own frontmatter line with `setFields`, so unknown keys,
 * comments and quoting stay as they are, and saves like any edit to the tab.
 */
export function WorkItemFields({ properties, edit, body }: { properties: FileProperty[]; edit: EditFrontMatter; body?: EditorBody }) {
  const items = useWorkItems() ?? []
  const sources = useStateSources()
  const path = use(WorkItemPathContext)
  const hasRepos = useRepos().length > 0
  const workspaceName = useWorkspaceName()
  const value = (key: string) => properties.find((p) => p.key === key)
  const type = scalar(value('type'))
  if (!WORK_ITEM_TYPES.includes(type as WorkItemType)) return null
  const workItemType = type as WorkItemType
  const set = (patch: Record<string, unknown>) => edit((yaml) => setFrontMatterFields(yaml, patch))

  const repo = path === null ? undefined : (workItemRepoOf(path) ?? '')
  const states = statesFor(sources, repo ?? '', workItemType)
  const state = pickerState(states, scalar(value('state')))
  const blocked = stateBlock(sources, repo ?? '', workItemType)
  // Backlog when the file has none, as the check reads it (Work Item 230).
  const queue = scalar(value('queue')) || DEFAULT_QUEUE
  const priority = scalar(value('priority'))
  const parent = scalar(value('parent'))
  const tagsProperty = value('tags')
  const tags = tagsProperty?.type === 'tags' ? tagsProperty.value : scalar(tagsProperty) ? [scalar(tagsProperty)] : []
  const parents = parentChoices(items, workItemType, repo)
  const own = items.find((checked) => checked.status === 'valid' && checked.path === path)

  return (
    <div role="group" aria-label="Work Item fields" className="flex flex-col gap-1.5 pb-1">
      {/* Which Repo holds it, since `#12` alone is ambiguous once there are Repos (Work Item 131). Its folder says, so it isn't edited here. */}
      {hasRepos && repo !== undefined && (
        <Field label="Repo">
          <span aria-label="Repo" className="truncate px-2">
            {repoName(repo, workspaceName)}
          </span>
        </Field>
      )}
      <Field label="State">
        <select
          aria-label="State"
          className={`${control} disabled:opacity-60`}
          disabled={blocked !== null}
          title={blocked ?? undefined}
          value={state.value}
          onChange={(event) => set({ state: event.target.value })}
        >
          {/* A State that isn't one of these shows as the file holds it, not as the first State. */}
          {!state.allowed && <option disabled>{state.value}</option>}
          {states.map((s) => (
            <option key={s.name}>{s.name}</option>
          ))}
        </select>
      </Field>
      {blocked && (
        <p role="status" className="text-muted-foreground px-2 text-[11px]">
          {blocked}
        </p>
      )}
      <Field label="Queue">
        <select aria-label="Queue" className={control} value={queue} onChange={(event) => set({ queue: event.target.value })}>
          {/* A value the check refuses shows as the file holds it, as the State picker does. */}
          {!QUEUES.includes(queue as Queue) && <option disabled>{queue}</option>}
          {QUEUES.map((q) => (
            <option key={q}>{q}</option>
          ))}
        </select>
      </Field>
      <Field label="Priority">
        <select
          aria-label="Priority"
          className={control}
          value={priority}
          onChange={(event) => set({ priority: event.target.value ? Number(event.target.value) : undefined })}
        >
          <option value="">None</option>
          {PRIORITIES.map((p) => (
            <option key={p}>{p}</option>
          ))}
        </select>
      </Field>
      {workItemType !== 'Epic' && (
        <Field label="Parent">
          <select
            aria-label="Parent"
            className={`${control} min-w-0 max-w-full`}
            value={parent}
            onChange={(event) => set({ parent: event.target.value ? Number(event.target.value) : undefined })}
          >
            <option value="">No Parent</option>
            {parents.map((item) => (
              <option key={item.path} value={item.id}>
                {workItemLabel({ status: 'valid', path: item.path, repo: item.repo, item })}
              </option>
            ))}
            {/* Until the list is read, the Parent the file names still shows. */}
            {parent && !parents.some((item) => String(item.id) === parent) && <option value={parent}>#{parent}</option>}
          </select>
        </Field>
      )}
      {hasStoryPoints(workItemType) && (
        <Field label="Story points">
          <StoryPoints value={scalar(value('storyPoints'))} onChange={(storyPoints) => set({ storyPoints })} />
        </Field>
      )}
      <Field label="Time spent">
        <TimeSpent value={scalar(value('timeSpent'))} onChange={(timeSpent) => set({ timeSpent })} />
      </Field>
      <Field label="Tags">
        <Tags values={tags} onChange={(next) => set({ tags: next.length > 0 ? next : undefined })} />
      </Field>
      <CustomFields
        properties={properties}
        definitions={repo === undefined ? undefined : fieldDefinitionsFor(sources, repo, workItemType)}
        stored={own?.status === 'valid' ? own.item.customFields : undefined}
        type={workItemType}
        set={set}
        body={body}
      />
    </div>
  )
}

function Field({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className="grid grid-cols-[minmax(7rem,0.75fr)_2fr_auto] items-center gap-2 text-[12px]">
      <span className="text-muted-foreground px-2">{label}</span>
      <div className="flex min-w-0">{children}</div>
      <span className="size-7" />
    </div>
  )
}

/** A number from 0, or blank for none; anything else goes back to what it was. */
function StoryPoints({ value, onChange }: { value: string; onChange: (value: number | undefined) => void }) {
  const [draft, setDraft] = useState(value)
  const [previous, setPrevious] = useState(value)
  if (previous !== value) {
    setPrevious(value)
    setDraft(value)
  }
  const commit = () => {
    const text = draft.trim()
    if (text === value) return
    if (text === '') return onChange(undefined)
    const points = Number(text)
    if (Number.isFinite(points) && points >= 0) onChange(points)
    else setDraft(value)
  }
  return (
    <input
      aria-label="Story points"
      type="number"
      min={0}
      placeholder="None"
      className={`${control} w-24`}
      value={draft}
      onChange={(event) => setDraft(event.target.value)}
      onBlur={commit}
      onKeyDown={(event) => {
        if (event.key === 'Enter') commit()
      }}
    />
  )
}

/**
 * Time spent (Work Item 205), kept as whole minutes and shown as hours and
 * minutes; typed as `90`, `1 h 30 min` or `1:30`. Anything else goes back to what it was.
 */
function TimeSpent({ value, onChange }: { value: string; onChange: (value: number | undefined) => void }) {
  const shown = /^\d+$/.test(value) ? formatTimeSpent(Number(value)) : value
  const [draft, setDraft] = useState(shown)
  const [previous, setPrevious] = useState(shown)
  if (previous !== shown) {
    setPrevious(shown)
    setDraft(shown)
  }
  const commit = () => {
    if (draft.trim() === shown) return
    const minutes = parseTimeSpent(draft)
    if (minutes === null) setDraft(shown)
    else if (minutes === undefined ? value !== '' : String(minutes) !== value) onChange(minutes)
    else setDraft(shown)
  }
  return (
    <input
      aria-label="Time spent"
      placeholder="None"
      className={`${control} w-28`}
      value={draft}
      onChange={(event) => setDraft(event.target.value)}
      onBlur={commit}
      onKeyDown={(event) => {
        if (event.key === 'Enter') commit()
      }}
    />
  )
}

/** Tags as chips; the box refuses "," and ";", which the Work Item check rejects. */
function Tags({ values, onChange }: { values: string[]; onChange: (values: string[]) => void }) {
  const [draft, setDraft] = useState('')
  const add = () => {
    const tag = draft.trim()
    if (!isTag(tag)) return
    if (!values.includes(tag)) onChange([...values, tag])
    setDraft('')
  }
  return (
    <div className="flex min-h-7 flex-wrap items-center gap-1">
      {values.map((tag) => (
        <span key={tag} className="bg-muted inline-flex items-center gap-1 rounded-sm px-1.5 py-0.5 text-[11px]">
          {tag}
          <button type="button" aria-label={`Remove tag ${tag}`} onClick={() => onChange(values.filter((t) => t !== tag))}>
            ×
          </button>
        </span>
      ))}
      <input
        aria-label="Add tag"
        placeholder={values.length === 0 ? 'None' : ''}
        className="min-w-20 flex-1 bg-transparent px-1 text-[12px] outline-none"
        value={draft}
        onChange={(event) => setDraft(event.target.value.replace(/[,;]/g, ''))}
        onBlur={add}
        onKeyDown={(event) => {
          if (event.key === 'Enter') {
            event.preventDefault()
            add()
          }
        }}
      />
    </div>
  )
}

/** A property's single value as text: '' when it's absent or not a plain value. */
function scalar(property: FileProperty | undefined): string {
  return property && 'value' in property && (typeof property.value === 'string' || typeof property.value === 'number') ? String(property.value) : ''
}
