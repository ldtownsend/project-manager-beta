import type { IDockviewPanelProps } from 'dockview-react'
import { useState, type ComponentType, type ReactNode } from 'react'
import { isMac } from '../platform'
import type { PanelParams } from '../shell/items'
import { useWorkspaceName } from '../shell/workspaceName'
import { AzureCliSetting } from './AzureCliSetting'
import { SETTINGS, settingDescription, settingsIn, type SettingId } from './declarations'
import { KeyboardShortcutsPage } from './KeyboardShortcutsPage'
import { SETTINGS_SECTIONS, settingsSection, type SettingsSectionId } from './sections'
import { ConnectionsList } from './ConnectionsList'
import { BrowserTabsSection, ChatBackendSection, ChatDefaultsSection, ClaudeCodeSection, ClockSection, NoteLinksSection, ReadAloudSection, ReposSetting, SettingsSection } from './SettingsSections'
import { SettingsSearchBox } from './SettingsSearchBox'
import { StatesSetting } from './StatesSetting'
import { AdoDefaultsSetting, RepoWorkItemsSetting } from './WorkItemsSettings'
import { matchingSettings, sectionsWithMatches, sectionToShow } from './settingsSearch'

/** Each declared setting's controls (Work Item 158); the type keeps the two lists in step. */
const SETTING_BODIES: Record<SettingId, ComponentType> = {
  noteLinks: NoteLinksSection,
  browserTabs: BrowserTabsSection,
  clock: ClockSection,
  // Connections (Work Item 165): every one on the Connections page, the Calendar's own beside its other settings.
  connections: ConnectionsList,
  calendarAccounts: CalendarConnections,
  readAloud: ReadAloudSection,
  claudeCode: ClaudeCodeSection,
  chatDefaults: ChatDefaultsSection,
  chatBackend: ChatBackendSection,
  keyboardShortcuts: KeyboardShortcutsPage,
  azureCli: AzureCliSetting,
  repos: ReposSetting,
  adoDefaults: AdoDefaultsSetting,
  repoWorkItems: RepoWorkItemsSetting,
  states: StatesSetting,
}

/**
 * The Settings Tab (Work Item 157, Epic 153): the `SettingsEditor` as a
 * dockview panel. The section shown is the tab's item, so the saved layout
 * restores it and `openSettings` can switch it.
 */
export function SettingsTab({ params, api }: IDockviewPanelProps<PanelParams>) {
  const item = params.item
  const show = (section: SettingsSectionId) => {
    if (item?.kind !== 'settings' || section === item.section) return
    api.updateParameters({ ...params, item: { ...item, section } } satisfies PanelParams)
  }
  return <SettingsEditor section={item?.kind === 'settings' ? item.section : undefined} onShowSection={show} workspaceGroup />
}

/**
 * Settings laid out as VS Code's Settings editor: a tree of sections on the
 * left, the chosen section's page on the right, rendering each of the
 * section's declared settings (`declarations.ts`, Work Item 158) through one
 * `SettingsSection`. Per-machine sections above (ADR 0002); with
 * `workspaceGroup`, below a divider under the Workspace's name, the
 * Workspace's own (ADR 0005). The Welcome window shows it without that group
 * (Work Item 160), since it holds no Workspace. A search box above the tree
 * (Work Item 159) narrows the tree to sections holding a matching setting and
 * the page to the matching settings; while the chosen section has no match,
 * the first that does is shown.
 */
export function SettingsEditor({
  section,
  onShowSection,
  workspaceGroup,
}: {
  /** The section to show; General for none or an unknown one. */
  section: SettingsSectionId | undefined
  onShowSection: (section: SettingsSectionId) => void
  /** Whether the tree ends with the Workspace's own settings. */
  workspaceGroup: boolean
}) {
  const selected = settingsSection(section)
  const workspaceName = useWorkspaceName()
  const [query, setQuery] = useState('')
  const matches = matchingSettings(query, SETTINGS, { isMac })
  const matchedSections = sectionsWithMatches(matches, SETTINGS)
  const offered = SETTINGS_SECTIONS.filter((each) => workspaceGroup || each.scope === 'machine')
  const shownId = sectionToShow(selected.id, matchedSections, offered)
  const current = shownId ? settingsSection(shownId) : undefined
  const show = (next: SettingsSectionId) => {
    if (next !== current?.id) onShowSection(next)
  }
  const listed = offered.filter((each) => matchedSections.has(each.id))
  const machine = listed.filter((each) => each.scope === 'machine')
  const workspace = listed.filter((each) => each.scope === 'workspace')
  const node = (each: (typeof SETTINGS_SECTIONS)[number]) => (
    <li
      key={each.id}
      role="treeitem"
      aria-selected={each.id === current?.id}
      tabIndex={0}
      className={`cursor-default rounded px-2 py-1 ${each.id === current?.id ? 'bg-background text-foreground' : 'text-muted-foreground hover:text-foreground'}`}
      onClick={() => show(each.id)}
      onKeyDown={(event) => {
        if (event.key === 'Enter' || event.key === ' ') {
          event.preventDefault()
          show(each.id)
        }
      }}
    >
      {each.title}
    </li>
  )

  return (
    <section aria-label="Settings" className="flex h-full text-sm">
      <nav aria-label="Settings sections" className="border-border bg-muted/50 w-52 shrink-0 overflow-auto border-r px-2 py-3">
        <SettingsSearchBox query={query} onChange={setQuery} />
        {listed.length === 0 && <p className="text-muted-foreground px-2 py-1">No settings match</p>}
        <ul role="tree" aria-label="Settings sections" className="space-y-0.5">
          {machine.map(node)}
          {workspace.length > 0 && (
            <>
              <li role="separator" className="border-border my-2 border-t" />
              {/* The Workspace's own settings: a group named for the Workspace, so it is clear which settings travel with the folder. */}
              <li role="none">
                <h3 className="text-muted-foreground px-2 py-1 text-xs font-semibold tracking-wide uppercase">{workspaceName}</h3>
                <ul role="group" aria-label={workspaceName} className="space-y-0.5">
                  {workspace.map(node)}
                </ul>
              </li>
            </>
          )}
        </ul>
      </nav>
      <div className="min-w-0 flex-1 overflow-auto">
        {current && (
          <Page title={current.title}>
            {/* While searching, only the matching settings of the page are shown, as VS Code's Settings editor does. */}
            {settingsIn(current.id)
              .filter((setting) => matches.has(setting.id))
              .map((setting) => {
                const Body = SETTING_BODIES[setting.id]
                return (
                  <SettingsSection
                    key={setting.id}
                    title={setting.title}
                    description={settingDescription(setting, { isMac })}
                    highlighted={query.trim() !== ''}
                  >
                    <Body />
                  </SettingsSection>
                )
              })}
          </Page>
        )}
      </div>
    </section>
  )
}

function CalendarConnections() {
  return <ConnectionsList feature="calendar" />
}

/** One section's page: its title, then its settings. */
function Page({ title, children }: { title: string; children: ReactNode }) {
  return (
    <div className="max-w-2xl space-y-6 px-8 py-6">
      <h2 className="text-lg font-semibold">{title}</h2>
      {children}
    </div>
  )
}
