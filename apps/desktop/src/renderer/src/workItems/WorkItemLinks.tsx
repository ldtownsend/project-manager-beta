import type { FileProperty } from '@pm/editor-ui/editor'
import { getCommandBindingIn } from '@pm/editor-ui/commands'
import { useCommandBindings } from '@pm/editor-ui/commands/react'
import { formatShortcut } from '@pm/editor-ui/shortcut'
import { ArrowLeft, ArrowRight, ExternalLink } from 'lucide-react'
import { createContext, use, type MouseEvent } from 'react'
import { workItemLinks, workItemRepoOf, type WorkItem } from '../../../shared/workItems'
import { opensToSide } from '../platform'
import { useWorkItems } from './useWorkItems'
import { WorkItemTypeIcon } from './WorkItemTypeIcon'

/** How a Work Item's tab goes to another (Work Item 189); given by its editor. */
export interface WorkItemNavigationValue {
  /** Shows the Work Item at `path` in this tab; with `toSide`, in a tab to the side instead. */
  follow: (path: string, options: { toSide: boolean }) => void
  back: () => void
  forward: () => void
  canGoBack: boolean
  canGoForward: boolean
}

export const WorkItemNavigation = createContext<WorkItemNavigationValue | null>(null)

/**
 * A Work Item's Parent and children under its title, each a link that shows
 * it in this tab, or ⌘-click to the side; back and forward buttons once the
 * tab has somewhere to go back or forward to (Work Item 189); and for one
 * synced from Azure DevOps, a link to its page there.
 */
export function WorkItemLinks({ properties, path }: { properties: FileProperty[]; path: string }) {
  const navigation = use(WorkItemNavigation)
  const bindings = useCommandBindings()
  const items = useWorkItems()
  const id = Number(scalar(properties, 'id'))
  const parentText = scalar(properties, 'parent')
  if (!navigation || !items || !Number.isInteger(id)) return null
  const repo = workItemRepoOf(path) ?? ''
  const { parent, children } = workItemLinks(items, {
    id,
    repo,
    parent: parentText === '' ? undefined : Number(parentText),
  })
  const own = items.find((checked) => checked.status === 'valid' && checked.repo === repo && checked.item.id === id)
  const webUrl = own?.status === 'valid' ? own.item.webUrl : undefined
  const hasHistory = navigation.canGoBack || navigation.canGoForward
  if (!parent && children.length === 0 && !hasHistory && !webUrl) return null

  const keyHint = (command: 'app.work-item-back' | 'app.work-item-forward') => {
    const binding = getCommandBindingIn(command, bindings)
    return binding ? ` (${formatShortcut(binding)})` : ''
  }
  const link = (item: WorkItem) => (
    <button
      key={item.path}
      type="button"
      data-work-item-link={item.path}
      data-done={item.done || undefined}
      className="hover:bg-accent inline-flex max-w-80 min-w-0 items-center gap-1 rounded px-1.5 py-0.5 text-left data-done:line-through data-done:opacity-60"
      title={`#${item.id} ${item.title} (${item.state})`}
      onClick={(event: MouseEvent) => navigation.follow(item.path, { toSide: opensToSide(event) })}
    >
      <WorkItemTypeIcon type={item.type} />
      <span className="truncate">
        #{item.id} {item.title}
      </span>
    </button>
  )

  return (
    <nav aria-label="Work Item links" className="text-muted-foreground mt-2 flex flex-col gap-1 text-[12px]">
      {webUrl && (
        <div className="flex min-w-0 items-center gap-1">
          {/* The window sends http(s) links to the system browser. */}
          <a
            href={webUrl}
            target="_blank"
            rel="noreferrer"
            data-ado-link
            title={webUrl}
            className="hover:bg-accent hover:text-foreground inline-flex items-center gap-1 rounded px-1.5 py-0.5"
          >
            <ExternalLink size={12} />
            Open #{id} in Azure DevOps
          </a>
        </div>
      )}
      {(parent || hasHistory) && (
        <div className="flex min-w-0 items-center gap-1">
          {hasHistory && (
            <>
              <button
                type="button"
                aria-label="Back"
                title={`Back${keyHint('app.work-item-back')}`}
                disabled={!navigation.canGoBack}
                className="hover:bg-accent rounded p-0.5 disabled:opacity-40"
                onClick={navigation.back}
              >
                <ArrowLeft size={14} />
              </button>
              <button
                type="button"
                aria-label="Forward"
                title={`Forward${keyHint('app.work-item-forward')}`}
                disabled={!navigation.canGoForward}
                className="hover:bg-accent mr-1 rounded p-0.5 disabled:opacity-40"
                onClick={navigation.forward}
              >
                <ArrowRight size={14} />
              </button>
            </>
          )}
          {parent && (
            <div role="group" aria-label="Parent" className="flex min-w-0 items-center gap-1">
              <span>Parent</span>
              {link(parent)}
            </div>
          )}
        </div>
      )}
      {children.length > 0 && (
        <div role="group" aria-label="Children" className="flex min-w-0 flex-wrap items-center gap-1">
          <span>Children</span>
          {children.map(link)}
        </div>
      )}
    </nav>
  )
}

/** The frontmatter's single value under `key` as text: '' when it has none. */
function scalar(properties: FileProperty[], key: string): string {
  const property = properties.find((p) => p.key === key)
  return property && 'value' in property && (typeof property.value === 'string' || typeof property.value === 'number') ? String(property.value) : ''
}
