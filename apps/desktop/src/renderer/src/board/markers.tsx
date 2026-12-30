import { customFieldTooltip, type ShownCustomField } from '../../../shared/customFieldValues'
import type { WorkItemType } from '../../../shared/workItems'

// The small marks a Work Item carries wherever the Board tab shows it: on a
// card of the Active Board and on a row of the Backlog's table.

/** Each type's marker: a short label and its colours. */
export const TYPE_MARKERS: Record<WorkItemType, { label: string; className: string }> = {
  Epic: { label: 'Epic', className: 'bg-orange-100 text-orange-800' },
  Feature: { label: 'Feature', className: 'bg-violet-100 text-violet-800' },
  'User Story': { label: 'Story', className: 'bg-sky-100 text-sky-800' },
  Bug: { label: 'Bug', className: 'bg-red-100 text-red-800' },
  Issue: { label: 'Issue', className: 'bg-fuchsia-100 text-fuchsia-800' },
}

/** A Work Item's tags as small pills; nothing when it has none. */
export function Tags({ tags }: { tags: readonly string[] }) {
  if (tags.length === 0) return null
  return (
    <div aria-label="Tags" className="flex flex-wrap gap-1">
      {tags.map((tag) => (
        <span key={tag} className="bg-muted text-muted-foreground rounded-full px-1.5 text-[11px] leading-4" title={tag}>
          {tag}
        </span>
      ))}
    </div>
  )
}

/**
 * A card's chosen Custom fields (docs/specs/board-settings-custom-fields.md, section 7): a small
 * bordered pill each, the display name muted then the value, cut off at the card's width with the
 * full value in the tooltip.
 */
export function CustomFieldPills({ fields }: { fields: readonly ShownCustomField[] }) {
  return fields.map((field) => (
    <span
      key={field.referenceName}
      data-custom-field={field.referenceName}
      title={customFieldTooltip(field)}
      className="border-border max-w-full truncate rounded border px-1 text-[11px] leading-4"
    >
      <span className="text-muted-foreground">{field.name}</span> {field.text}
    </span>
  ))
}
