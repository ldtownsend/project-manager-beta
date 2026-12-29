import { BookOpen, Bug, Crown, TrafficCone, Trophy, type LucideIcon } from 'lucide-react'
import type { WorkItemType } from '../../../shared/workItems'
import { useWorkItems } from './useWorkItems'

/** Each type's icon, in the shape and colour Azure DevOps gives it (Work Item 140). */
const TYPE_ICONS: Record<WorkItemType, { Icon: LucideIcon; color: string }> = {
  Epic: { Icon: Crown, color: '#ff7b00' },
  Feature: { Icon: Trophy, color: '#773b93' },
  'User Story': { Icon: BookOpen, color: '#009ccc' },
  Bug: { Icon: Bug, color: '#cc293d' },
  Issue: { Icon: TrafficCone, color: '#b4009e' },
}

/** A Work Item type's icon: a crown, trophy, book, bug or traffic cone. */
export function WorkItemTypeIcon({ type }: { type: WorkItemType }) {
  const { Icon, color } = TYPE_ICONS[type]
  return <Icon data-type-icon={type} aria-hidden size={14} strokeWidth={2.25} color={color} className="shrink-0" />
}

/** The type icon for the Work Item at `path`, once it is read; nothing when there is no such Work Item. */
export function WorkItemTypeIconFor({ path }: { path: string }) {
  const checked = useWorkItems()?.find((candidate) => candidate.path === path)
  return checked?.status === 'valid' ? <WorkItemTypeIcon type={checked.item.type} /> : null
}
