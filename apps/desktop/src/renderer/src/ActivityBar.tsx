// Settings is a Tab, opened from the gear in the title bar (Work Item 157), so it has no view here.
export type SideView = 'explorer' | 'workItems' | 'search'

export const SIDE_VIEWS: { id: SideView; label: string; icon: React.ReactNode }[] = [
  {
    id: 'explorer',
    label: 'Explorer',
    icon: <path d="M4 4h6l2 2h8v13H4z" />,
  },
  {
    id: 'workItems',
    label: 'Work Items',
    icon: (
      <>
        <rect x="4" y="4" width="16" height="16" rx="2" />
        <path d="M8 9h8M8 13h8M8 17h5" />
      </>
    ),
  },
  {
    id: 'search',
    label: 'Search',
    icon: (
      <>
        <circle cx="11" cy="11" r="6" />
        <path d="m20 20-4.5-4.5" />
      </>
    ),
  },
]

/**
 * The VS Code-style strip on the far left. Clicking a view shows it in the
 * Sidebar; clicking the view already shown hides the Sidebar, as ⌘B does.
 */
export function ActivityBar({
  view,
  sidebarHidden,
  onSelect,
}: {
  view: SideView
  sidebarHidden: boolean
  onSelect: (view: SideView) => void
}) {
  return (
    <nav aria-label="Activity bar" className="border-border bg-muted flex flex-col items-center gap-1 border-r py-2">
      {SIDE_VIEWS.map(({ id, label, icon }) => {
        const shown = id === view && !sidebarHidden
        return (
          <button
            key={id}
            type="button"
            aria-label={label}
            aria-pressed={shown}
            title={label}
            className={`flex size-9 items-center justify-center rounded-md ${shown ? 'text-foreground bg-background' : 'text-muted-foreground hover:text-foreground'}`}
            onClick={() => onSelect(id)}
          >
            <svg
              aria-hidden
              viewBox="0 0 24 24"
              className="size-5"
              fill="none"
              stroke="currentColor"
              strokeWidth="1.6"
              strokeLinecap="round"
              strokeLinejoin="round"
            >
              {icon}
            </svg>
          </button>
        )
      })}
    </nav>
  )
}
