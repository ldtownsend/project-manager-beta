/**
 * The sections of the Settings Tab (Work Item 157, Epic 153), in the order its
 * tree shows them: the app's own per-machine settings first (ADR 0002), then,
 * below a divider under a heading naming the Workspace, the Workspace's own
 * settings from its `.project-manager.json` (ADR 0005). Each section is a flat
 * page; a disclosure arrow comes only once a section has sub-pages, and none
 * do yet.
 */
export interface SettingsSectionInfo {
  id: SettingsSectionId
  title: string
  /** Per-machine, or the Workspace's own. */
  scope: 'machine' | 'workspace'
}

export type SettingsSectionId = 'general' | 'clock' | 'keyboard' | 'connections' | 'calendar' | 'speech' | 'claude' | 'azure' | 'repos' | 'workItems' | 'states'

export const SETTINGS_SECTIONS: readonly SettingsSectionInfo[] = [
  { id: 'general', title: 'General', scope: 'machine' },
  { id: 'clock', title: 'Clock', scope: 'machine' },
  { id: 'keyboard', title: 'Keyboard Shortcuts', scope: 'machine' },
  { id: 'connections', title: 'Connections', scope: 'machine' },
  { id: 'calendar', title: 'Calendar', scope: 'machine' },
  { id: 'speech', title: 'Speech', scope: 'machine' },
  { id: 'claude', title: 'Claude', scope: 'machine' },
  { id: 'azure', title: 'Azure DevOps', scope: 'machine' },
  { id: 'repos', title: 'Repos', scope: 'workspace' },
  { id: 'workItems', title: 'Work Items', scope: 'workspace' },
  { id: 'states', title: 'States', scope: 'workspace' },
]

export const DEFAULT_SETTINGS_SECTION: SettingsSectionId = 'general'

/** The section with `id`, or General for an id a saved layout holds that no longer exists. */
export function settingsSection(id: string | undefined): SettingsSectionInfo {
  return SETTINGS_SECTIONS.find((section) => section.id === id) ?? SETTINGS_SECTIONS[0]!
}
