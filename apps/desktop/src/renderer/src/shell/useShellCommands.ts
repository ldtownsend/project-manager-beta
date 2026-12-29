import { getCommand, type AppCommandId } from '@pm/editor-ui/commands'
import { useWindowCommands } from '@pm/editor-ui/commands/react'
import type { DockviewApi } from 'dockview-react'
import { closeActive, cycleTab, focusGroup, goToLastChat, goToLastTerminal, openNewChat, openNewTab, openNewTerminal, splitActive } from './tabs'

/** A command of the shell: its id in the app's single command list, and what it does. */
export interface ShellCommand {
  command: AppCommandId
  enabled?: () => boolean
  run: () => void
}

/** The shell's commands, which both their shortcuts and ⌘P run. */
export function shellCommands(api: DockviewApi | null, toggleSidebar: () => void): ShellCommand[] {
  /** Binds a command to an action on the tab area, enabled only once the tab area is ready. */
  const onTabs = (id: AppCommandId, action: (api: DockviewApi) => void): ShellCommand => ({
    command: id,
    enabled: () => api !== null && getCommand(id).isEnabled({ groupCount: api.groups.length }),
    run: () => {
      if (api) action(api)
    },
  })

  return [
    onTabs('app.new-tab', (api) => openNewTab(api)),
    onTabs('app.close-tab', closeActive),
    onTabs('app.next-tab', (api) => cycleTab(api, 1)),
    onTabs('app.previous-tab', (api) => cycleTab(api, -1)),
    onTabs('app.split-right', (api) => splitActive(api, 'right')),
    onTabs('app.split-down', (api) => splitActive(api, 'bottom')),
    onTabs('app.focus-group-1', (api) => focusGroup(api, 0)),
    onTabs('app.focus-group-2', (api) => focusGroup(api, 1)),
    onTabs('app.focus-group-3', (api) => focusGroup(api, 2)),
    onTabs('app.focus-group-4', (api) => focusGroup(api, 3)),
    onTabs('app.new-terminal', openNewTerminal),
    onTabs('app.last-terminal', goToLastTerminal),
    onTabs('app.new-chat', openNewChat),
    onTabs('app.last-chat', goToLastChat),
    { command: 'app.toggle-sidebar', run: toggleSidebar },
  ]
}

/** Runs the shell's commands (and any `extra` ones) from their shortcuts in the app's single command list. */
export function useShellCommands(api: DockviewApi | null, toggleSidebar: () => void, extra: ShellCommand[] = []) {
  useWindowCommands([...shellCommands(api, toggleSidebar), ...extra], { scope: 'app' })
}
