import { settingDescription, settingsIn, shownOnBoardPage, type SettingDeclaration, type SettingId } from './declarations'
import { boardSectionRepo, pageKind, type SettingsSectionId } from './sections'

/**
 * The Settings search box (Work Item 159): which settings a query matches, by
 * a case-insensitive substring of their title or description, and which
 * sections hold one. A blank query matches everything, so the Tab is as it
 * was. Pure, so it is tested on its own and the box stays small.
 */
export function normalizeQuery(query: string): string {
  return query.trim().toLowerCase()
}

/** The ids of the settings `query` matches; every id when the query is blank. */
export function matchingSettings(query: string, settings: readonly SettingDeclaration[], platform: { isMac: boolean }): Set<SettingId> {
  const needle = normalizeQuery(query)
  const matched = settings.filter(
    (setting) => needle === '' || setting.title.toLowerCase().includes(needle) || settingDescription(setting, platform).toLowerCase().includes(needle),
  )
  return new Set(matched.map((setting) => setting.id))
}

/**
 * The settings a section's page shows: those `matches` holds, in declaration
 * order, and on a Board page only those for its Repo's backend (`adoOnly`,
 * ADO #700). A section with none is left out of the tree.
 */
export function pageSettings(id: SettingsSectionId, matches: Set<SettingId>, adoRepo: (repo: string) => boolean): SettingDeclaration[] {
  const repo = boardSectionRepo(id)
  return settingsIn(pageKind(id)).filter((setting) => matches.has(setting.id) && (repo === null || shownOnBoardPage(setting, adoRepo(repo))))
}

/** The section to show: the current one if it is listed (has a match), else the first listed, else none. */
export function sectionToShow(current: SettingsSectionId, listed: readonly { id: SettingsSectionId }[]): SettingsSectionId | undefined {
  return (listed.find((section) => section.id === current) ?? listed[0])?.id
}
