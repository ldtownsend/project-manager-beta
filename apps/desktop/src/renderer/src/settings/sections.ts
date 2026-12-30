/**
 * The sections of the Settings Tab (Work Item 157, Epic 153), in the order its
 * tree shows them: the app's own per-machine settings first (ADR 0002), then,
 * below a divider under a heading naming the Workspace, the Workspace's own
 * settings from its `.project-manager.json` (ADR 0005). Each section is a flat
 * page, but for the Board pages (ADO #690): one per Repo and the home repo,
 * under a Boards node at the end of the Workspace's group, made from the
 * Workspace's Repos (`boardSections`).
 */
export interface SettingsSectionInfo {
  id: SettingsSectionId
  title: string
  /** Per-machine, or the Workspace's own. */
  scope: 'machine' | 'workspace'
}

/** The sections every window has. */
export type FixedSectionId = 'general' | 'clock' | 'keyboard' | 'connections' | 'calendar' | 'speech' | 'claude' | 'azure' | 'repos' | 'workItems' | 'states'

/** A Repo's Board page (`board:` and the Repo's name, `board:` alone the home repo's). */
export type BoardSectionId = `board:${string}`

export type SettingsSectionId = FixedSectionId | BoardSectionId

/** What a page's settings are declared under (`declarations.ts`): its own id, or `board` for every Board page. */
export type SettingsPageKind = FixedSectionId | 'board'

export const SETTINGS_SECTIONS: readonly (SettingsSectionInfo & { id: FixedSectionId })[] = [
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

const BOARD_PREFIX = 'board:'

/** The Board page of the Repo called `repo` (`''` the home repo), for opening Settings on it. */
export const boardSection = (repo: string): BoardSectionId => `${BOARD_PREFIX}${repo}`

/** The Repo a Board page is for (`''` the home repo); null for any other section. */
export const boardSectionRepo = (id: string): string | null => (id.startsWith(BOARD_PREFIX) ? id.slice(BOARD_PREFIX.length) : null)

/** What the page's settings are declared under. */
export const pageKind = (id: SettingsSectionId): SettingsPageKind => (boardSectionRepo(id) === null ? (id as FixedSectionId) : 'board')

/** The Board pages, the home repo's first, titled by Repo name (the home repo's by the Workspace's). */
export function boardSections(repos: readonly string[], workspaceName: string): SettingsSectionInfo[] {
  return ['', ...repos.filter((repo) => repo !== '')].map((repo) => ({ id: boardSection(repo), title: repo || workspaceName, scope: 'workspace' }))
}

/** The section with `id` among `sections`, or General for an id a saved layout holds that no longer exists. */
export function settingsSection(id: string | undefined, sections: readonly SettingsSectionInfo[] = SETTINGS_SECTIONS): SettingsSectionInfo {
  return sections.find((section) => section.id === id) ?? SETTINGS_SECTIONS[0]!
}
