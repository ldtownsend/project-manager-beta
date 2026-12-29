import type { ReactNode } from 'react'

/**
 * One section of the Sidebar, such as Claude Sessions or Files (Work Item
 * 181): a header that collapses and expands it on a click, as VS Code's views
 * do, with room for the section's own buttons beside the title. The section is
 * a region named by its title, and the header a level-3 heading.
 */
export function SidebarSection({
  title,
  collapsed,
  onToggle,
  actions,
  fill = false,
  children,
}: {
  title: string
  collapsed: boolean
  onToggle: () => void
  /** Buttons shown at the right of the header, such as New Terminal. */
  actions?: ReactNode
  /** Takes the Sidebar's height left over, so the section's empty space is its own to right-click. */
  fill?: boolean
  children: ReactNode
}) {
  return (
    <section aria-label={title} className={`relative pb-2 ${fill ? 'flex flex-1 flex-col' : ''}`}>
      <div className="flex items-center justify-between pr-3 pl-1">
        <h3 className="text-muted-foreground min-w-0 flex-1 text-xs font-semibold">
          <button type="button" aria-expanded={!collapsed} className="hover:text-foreground flex w-full items-center gap-0.5 py-0.5 text-left" onClick={onToggle}>
            <svg aria-hidden viewBox="0 0 16 16" width="14" height="14" className={collapsed ? '' : 'rotate-90'} fill="none" stroke="currentColor" strokeWidth="1.5">
              <path d="M6 4l4 4-4 4" />
            </svg>
            <span className="truncate">{title}</span>
          </button>
        </h3>
        {actions}
      </div>
      {!collapsed && children}
    </section>
  )
}
