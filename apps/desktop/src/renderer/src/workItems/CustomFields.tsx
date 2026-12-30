import type { EditorBody, FileProperty } from '@pm/editor-ui/editor'
import { useId, useState, type ReactNode } from 'react'
import { parse as parseYaml } from 'yaml'
import type { AdoFieldDefinition } from '../../../shared/ado'
import { customFieldAccess, customFieldKind } from '../../../shared/customFields'
import {
  isCustomFieldKey, longTextSections, MAX_CUSTOM_STRING_LENGTH, tabCustomFields, type FrontMatterCustomValue, type TabCustomField,
} from '../../../shared/tabCustomFields'

const control = 'border-border bg-background h-7 rounded border px-2 text-[12px] outline-none placeholder:text-muted-foreground/70'

/**
 * A Work Item's short Custom fields in its Tab's properties panel
 * (docs/specs/board-settings-custom-fields.md, sections 5 and 6, ADO #697),
 * below a "Custom fields" divider: each labelled with its display name, its
 * reference name in the tooltip, and the control its kind gets. Each change
 * sets its own dotted frontmatter key, which the save checks. Long-text
 * fields are body sections (ADO #698): the ones the body has no heading for
 * are offered in an "Add section" row, which adds the heading.
 */
export function CustomFields({
  properties,
  definitions,
  stored,
  type,
  set,
  body,
}: {
  properties: FileProperty[]
  /** The type's field definitions; undefined before they are cached. */
  definitions: readonly AdoFieldDefinition[] | undefined
  /** The Work Item's cached Custom field values, as ADO returns them. */
  stored: Readonly<Record<string, unknown>> | undefined
  type: string
  set: (patch: Record<string, unknown>) => void
  /** The body's headings, and the way to add one. */
  body?: EditorBody
}) {
  const written = frontMatterCustomValues(properties)
  const fields = tabCustomFields(definitions, stored)
  const known = new Set(fields.map((field) => field.definition.referenceName))
  const others = Object.keys(written).filter((ref) => !known.has(ref))
  // An editable long-text field whose section the body hasn't, by its heading or reference name.
  const headings = new Set(body?.headings.map((heading) => heading.trim().toLowerCase()))
  const missing = longTextSections(definitions).filter(
    ({ access, heading, definition }) =>
      access === 'editable' && !headings.has(heading.toLowerCase()) && !headings.has(definition.referenceName.toLowerCase()),
  )
  if (fields.length === 0 && others.length === 0 && missing.length === 0) return null
  return (
    <div role="group" aria-label="Custom fields" className="flex flex-col gap-1.5">
      <div role="separator" aria-hidden className="text-muted-foreground flex items-center gap-2 px-2 pt-1 text-[11px]">
        <span>Custom fields</span>
        <span className="border-border flex-1 border-t" />
      </div>
      {fields.map((field) => {
        const ref = field.definition.referenceName
        const value = ref in written ? written[ref]! : field.value
        return <CustomFieldRow key={ref} field={field} value={value} stored={stored?.[ref]} onChange={(next) => set({ [ref]: next })} />
      })}
      {others.map((ref) => (
        <OtherKey key={ref} reference={ref} value={written[ref]!} warning={otherKeyWarning(ref, definitions, type)} onRemove={() => set({ [ref]: undefined })} />
      ))}
      {body && missing.length > 0 && (
        <div role="group" aria-label="Add section" className="grid grid-cols-[minmax(7rem,0.75fr)_2fr_auto] items-start gap-2 text-[12px]">
          <span className="text-muted-foreground truncate px-2 leading-7">Add section</span>
          <div className="flex min-w-0 flex-wrap gap-1">
            {missing.map(({ definition, heading }) => (
              <button
                key={definition.referenceName}
                type="button"
                title={`Add a “${heading}” section (${definition.referenceName}) to the body`}
                className="border-border hover:bg-muted h-7 max-w-full truncate rounded border px-2"
                onClick={() => body.addSection(heading)}
              >
                {heading}
              </button>
            ))}
          </div>
          <span className="size-7" />
        </div>
      )}
    </div>
  )
}

/** The dotted keys the frontmatter holds now, as plain values. The editor keeps each as its own raw line, since its key has a dot. */
function frontMatterCustomValues(properties: FileProperty[]): Record<string, FrontMatterCustomValue> {
  const values: Record<string, FrontMatterCustomValue> = {}
  for (const property of properties) {
    if (!isCustomFieldKey(property.key)) continue
    let value: unknown = 'value' in property ? property.value : null
    if (property.type === 'unsupported') {
      try {
        value = (parseYaml(property.raw) as Record<string, unknown> | null)?.[property.key] ?? null
      } catch {
        value = property.raw
      }
    }
    values[property.key] = value === null || ['string', 'number', 'boolean'].includes(typeof value) ? (value as FrontMatterCustomValue) : JSON.stringify(value)
  }
  return values
}

/** Why a dotted key the Tab doesn't show is dropped on a save, as the check warns; none before the definitions are cached. */
function otherKeyWarning(ref: string, definitions: readonly AdoFieldDefinition[] | undefined, type: string): string | null {
  if (!definitions) return null
  const definition = definitions.find((field) => field.referenceName === ref)
  if (!definition || customFieldAccess(ref, definition) === 'never') return `${ref} isn't a field on ${type}.`
  const kind = customFieldKind(definition)
  return kind === 'plainText' || kind === 'html' ? `${definition.name} is long text, which its body section holds.` : null
}

function Row({ field, children }: { field: TabCustomField; children: ReactNode }) {
  const { name, referenceName, alwaysRequired } = field.definition
  return (
    <div data-custom-field={referenceName} className="grid grid-cols-[minmax(7rem,0.75fr)_2fr_auto] items-center gap-2 text-[12px]">
      <span className="text-muted-foreground truncate px-2" title={referenceName}>
        {name}
        {alwaysRequired && (
          <span aria-label="required" className="text-destructive">
            {' *'}
          </span>
        )}
      </span>
      <div className="flex min-w-0">{children}</div>
      <span className="size-7" />
    </div>
  )
}

const text = (value: FrontMatterCustomValue) => (value === null ? '' : String(value))

function CustomFieldRow({
  field,
  value,
  stored,
  onChange,
}: {
  field: TabCustomField
  value: FrontMatterCustomValue
  stored: unknown
  onChange: (value: FrontMatterCustomValue) => void
}) {
  const { definition, kind } = field
  const label = definition.name
  if (field.access === 'read-only') {
    // An identity's display name, with its unique name in the tooltip; anything else as plain text.
    const unique = kind === 'identity' && stored && typeof stored === 'object' ? (stored as { uniqueName?: unknown }).uniqueName : undefined
    return (
      <Row field={field}>
        <span aria-label={label} className="truncate px-2" title={typeof unique === 'string' ? unique : text(value)}>
          {text(value)}
        </span>
      </Row>
    )
  }
  switch (kind) {
    case 'boolean':
      return (
        <Row field={field}>
          <label className="flex h-7 items-center gap-2 px-2">
            <input aria-label={label} type="checkbox" checked={value === true} onChange={(event) => onChange(event.target.checked)} />
            {value === null && <span className="text-muted-foreground/70">Empty</span>}
          </label>
        </Row>
      )
    case 'dateTime':
      return (
        <Row field={field}>
          <input
            aria-label={label}
            type="date"
            className={`${control} ${value === null ? 'text-muted-foreground/70' : ''}`}
            value={typeof value === 'string' ? value : ''}
            onChange={(event) => onChange(event.target.value || null)}
          />
        </Row>
      )
    case 'picklist':
      return (
        <Row field={field}>
          {definition.suggested ? <Suggested field={field} value={value} onChange={onChange} /> : <Picklist field={field} value={value} onChange={onChange} />}
        </Row>
      )
    case 'integer':
    case 'double':
      return (
        <Row field={field}>
          <Typed
            label={label}
            value={text(value)}
            inputType="number"
            step={kind === 'integer' ? 1 : 'any'}
            onCommit={(draft) => {
              if (draft === '') return onChange(null)
              const number = Number(draft)
              return Number.isFinite(number) && (kind === 'double' || Number.isInteger(number)) ? onChange(number) : false
            }}
          />
        </Row>
      )
    default:
      return (
        <Row field={field}>
          <Typed label={label} value={text(value)} maxLength={MAX_CUSTOM_STRING_LENGTH} onCommit={(draft) => onChange(draft === '' ? null : draft)} />
        </Row>
      )
  }
}

/** A closed picklist: its items, and a value no longer among them as an extra "(not in list)" option. */
function Picklist({ field, value, onChange }: { field: TabCustomField; value: FrontMatterCustomValue; onChange: (value: FrontMatterCustomValue) => void }) {
  const items = field.definition.allowedValues
  const current = text(value)
  const missing = value !== null && !items.some((item) => String(item) === current)
  return (
    <select
      aria-label={field.definition.name}
      className={`${control} min-w-0 max-w-full ${value === null ? 'text-muted-foreground/70' : ''}`}
      value={current}
      onChange={(event) => {
        const item = items.find((candidate) => String(candidate) === event.target.value)
        onChange(item ?? null)
      }}
    >
      <option value="">Empty</option>
      {missing && (
        <option value={current} disabled>
          {current} (not in list)
        </option>
      )}
      {items.map((item) => (
        <option key={String(item)} value={String(item)}>
          {item}
        </option>
      ))}
    </select>
  )
}

/** A "suggested" picklist: its items to pick from, and any other value typed. */
function Suggested({ field, value, onChange }: { field: TabCustomField; value: FrontMatterCustomValue; onChange: (value: FrontMatterCustomValue) => void }) {
  const list = useId()
  const numeric = field.definition.type === 'picklistInteger' || field.definition.type === 'picklistDouble'
  return (
    <>
      <Typed
        label={field.definition.name}
        value={text(value)}
        list={list}
        onCommit={(draft) => {
          if (draft === '') return onChange(null)
          if (!numeric) return onChange(draft)
          const number = Number(draft)
          return Number.isFinite(number) && (field.definition.type === 'picklistDouble' || Number.isInteger(number)) ? onChange(number) : false
        }}
      />
      <datalist id={list}>
        {field.definition.allowedValues.map((item) => (
          <option key={String(item)} value={String(item)} />
        ))}
      </datalist>
    </>
  )
}

/** A text or number box that sets its field when it's left or Enter is pressed; a value `onCommit` refuses (false) goes back to what it was. */
function Typed({
  label,
  value,
  onCommit,
  inputType = 'text',
  ...rest
}: {
  label: string
  value: string
  onCommit: (draft: string) => void | false
  inputType?: 'text' | 'number'
  step?: number | 'any'
  maxLength?: number
  list?: string
}) {
  const [draft, setDraft] = useState(value)
  const [previous, setPrevious] = useState(value)
  if (previous !== value) {
    setPrevious(value)
    setDraft(value)
  }
  const commit = () => {
    const next = draft.trim()
    if (next === value) return
    if (onCommit(next) === false) setDraft(value)
  }
  return (
    <input
      aria-label={label}
      type={inputType}
      placeholder="Empty"
      className={`${control} min-w-0 flex-1`}
      value={draft}
      onChange={(event) => setDraft(event.target.value)}
      onBlur={commit}
      onKeyDown={(event) => {
        if (event.key === 'Enter') commit()
      }}
      {...rest}
    />
  )
}

/** A dotted key the Tab shows no field for: as written, with why a save drops it, and a way to take it out. */
function OtherKey({ reference, value, warning, onRemove }: { reference: string; value: FrontMatterCustomValue; warning: string | null; onRemove: () => void }) {
  return (
    <div data-custom-field={reference} className="grid grid-cols-[minmax(7rem,0.75fr)_2fr_auto] items-center gap-2 text-[12px]">
      <span className="text-muted-foreground truncate px-2" title={reference}>
        {reference}
      </span>
      <div className="flex min-w-0 flex-col">
        <span className="truncate px-2">{text(value)}</span>
        {warning && (
          <span role="status" className="px-2 text-[11px] text-amber-600 dark:text-amber-400">
            {warning}
          </span>
        )}
      </div>
      <button type="button" aria-label={`Remove ${reference}`} className="text-muted-foreground hover:text-foreground size-7" onClick={onRemove}>
        ×
      </button>
    </div>
  )
}
