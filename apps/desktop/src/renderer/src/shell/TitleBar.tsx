import type { ReactNode } from 'react'
import { Settings } from 'lucide-react'
import { getCommandBindingIn } from '@pm/editor-ui/commands'
import { useCommandBindings } from '@pm/editor-ui/commands/react'
import { formatShortcut } from '@pm/editor-ui/shortcut'
import { useAppSettings } from '../settings/useAppSettings'
import { TitleBarClock, TitleBarTimer } from './TitleBarClock'

/**
 * The strip across the top of a Workspace window: three columns, the clock
 * (Work Item 191) and the timer (Work Item 197) on the left, the "Open anything" box in the centre (the same QuickOpen
 * palette as ⌘P), and on the right the gear that opens the Settings Tab (Work
 * Item 157). The right slot is a row, the gear last: `right` goes before it,
 * which is Read aloud's notice (Work Item 148) and will be its player (Work
 * Item 150). The two side columns are equal and can't be pushed wider, so the
 * box stays put whatever comes and goes in either side slot, the clock ticking
 * and the timer running included. The clock goes on the right, before the
 * gear, when Settings says so.
 */
export function TitleBar({ onOpenAnything, onOpenSettings, right }: { onOpenAnything: () => void; onOpenSettings: () => void; right?: ReactNode }) {
  // Through the hook, so a rebinding in Settings shows here at once (Work Item 163).
  const bindings = useCommandBindings()
  const binding = getCommandBindingIn('app.quick-open', bindings)
  const shortcut = binding ? formatShortcut(binding) : null
  const settingsBinding = getCommandBindingIn('app.settings', bindings)
  const clock = useAppSettings().settings.clock
  return (
    <header aria-label="Title bar" className="border-border bg-muted col-span-3 grid grid-cols-[minmax(0,1fr)_minmax(0,28rem)_minmax(0,1fr)] items-center gap-3 border-b px-3 py-1">
      <div data-title-bar-slot="left" className="flex min-w-0 items-center gap-2 overflow-hidden">
        {clock.position === 'left' && <TitleBarClock settings={clock} />}
        <TitleBarTimer />
      </div>
      <button
        type="button"
        className="border-border bg-background text-muted-foreground hover:text-foreground flex w-full items-center gap-2 rounded-md border px-2 py-0.5 text-xs"
        onClick={onOpenAnything}
      >
        <svg
          aria-hidden
          viewBox="0 0 24 24"
          className="size-3.5"
          fill="none"
          stroke="currentColor"
          strokeWidth="1.6"
          strokeLinecap="round"
        >
          <circle cx="11" cy="11" r="6" />
          <path d="m20 20-4.5-4.5" />
        </svg>
        <span className="flex-1 text-left">Open anything</span>
        {shortcut && <kbd className="font-sans">{shortcut}</kbd>}
      </button>
      <div data-title-bar-slot="right" className="flex min-w-0 items-center justify-end gap-2">
        {right}
        {clock.position === 'right' && <TitleBarClock settings={clock} />}
        <button
          type="button"
          aria-label="Settings"
          title={settingsBinding ? `Settings (${formatShortcut(settingsBinding)})` : 'Settings'}
          className="text-muted-foreground hover:text-foreground hover:bg-background flex size-6 shrink-0 items-center justify-center rounded-md"
          onClick={onOpenSettings}
        >
          <Settings aria-hidden className="size-4" strokeWidth={1.6} />
        </button>
      </div>
    </header>
  )
}
