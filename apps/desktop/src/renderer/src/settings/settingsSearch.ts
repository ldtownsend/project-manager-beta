import { settingDescription, type SettingDeclaration, type SettingId } from './declarations'
import type { SettingsSectionId } from './sections'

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

/** The sections holding a matched setting, in declaration order. */
export function sectionsWithMatches(matches: Set<SettingId>, settings: readonly SettingDeclaration[]): Set<SettingsSectionId> {
  return new Set(settings.filter((setting) => matches.has(setting.id)).map((setting) => setting.section))
}

/** The section to show: the current one if it has a match, else the first that does, else none. */
export function sectionToShow(current: SettingsSectionId, sections: Set<SettingsSectionId>, order: readonly { id: SettingsSectionId }[]): SettingsSectionId | undefined {
  if (sections.has(current)) return current
  return order.find((section) => sections.has(section.id))?.id
}
