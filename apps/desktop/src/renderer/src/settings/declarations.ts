import type { SettingsPageKind } from './sections'

/**
 * The app's settings, declared once each (Work Item 158): an id, the section
 * of the Settings Tab it lives in, a title and a one-line description. The
 * Tab renders every setting of a section from these, through one
 * `SettingsSection`, with the setting's controls from `SETTING_BODIES` in
 * `SettingsTab.tsx`. Data rather than JSX, so a Settings search box (Work Item
 * 159) and Quick Open entries can list them. A description that depends on
 * the platform is a function of it, so this list stays free of the DOM.
 */
export interface SettingDeclaration {
  id: SettingId
  /** Its section, or `board` for one on every Repo's Board page. */
  section: SettingsPageKind
  title: string
  description: string | ((platform: { isMac: boolean }) => string)
  /** A Board page setting shown only on an Azure DevOps Repo's page. */
  adoOnly?: true
}

export type SettingId =
  | 'noteLinks'
  | 'browserTabs'
  | 'clock'
  | 'keyboardShortcuts'
  | 'connections'
  | 'calendarAccounts'
  | 'readAloud'
  | 'claudeCode'
  | 'chatDefaults'
  | 'chatBackend'
  | 'azureCli'
  | 'repos'
  | 'adoDefaults'
  | 'repoWorkItems'
  | 'states'
  | 'boardColumns'
  | 'boardFields'

export const SETTINGS: readonly SettingDeclaration[] = [
  {
    id: 'noteLinks',
    section: 'general',
    title: 'Links in Notes',
    description: ({ isMac }) =>
      `Where a web link in a Note opens. ${isMac ? '⌘⇧-click a link, or ⌘-click its Open button' : 'Ctrl+Shift-click a link, or Ctrl-click its Open button'}, to open it the other way.`,
  },
  {
    id: 'browserTabs',
    section: 'general',
    title: 'Browser Tabs',
    description: 'Browser Tabs share one set of cookies and sign-ins, kept on this machine across relaunches.',
  },
  {
    id: 'clock',
    section: 'clock',
    title: 'Clock',
    description: 'The clock in the title bar: where it shows, whether it shows seconds, 24-hour or 12-hour time, the date and its format, and the time zones shown side by side. Kept on this machine.',
  },
  {
    id: 'keyboardShortcuts',
    section: 'keyboard',
    title: 'Keyboard Shortcuts',
    description: 'Click a shortcut, press the keys you want, then Enter. Backspace unbinds it; Escape keeps what was there. Shortcuts are kept on this machine.',
  },
  {
    id: 'connections',
    section: 'connections',
    title: 'Connections',
    description: 'The accounts, keys and sign-ins the app uses, grouped by the feature that uses them. Each also shows on its feature’s page. Kept on this machine, with secrets in the OS keychain.',
  },
  {
    id: 'calendarAccounts',
    section: 'calendar',
    title: 'Calendar accounts',
    description: 'External calendars shown in the Calendar, read-only. Kept on this machine.',
  },
  {
    id: 'readAloud',
    section: 'speech',
    title: 'Read aloud',
    description: 'The voice that reads text aloud. Azure Speech sends the text being read to Microsoft; the local voice runs on this machine and sends nothing.',
  },
  {
    id: 'claudeCode',
    section: 'claude',
    title: 'Claude Code',
    description: 'The installed claude that Chats and Terminals run. To update it, run claude update in a Terminal.',
  },
  {
    id: 'chatDefaults',
    section: 'claude',
    title: 'Chat defaults',
    description: 'The permission mode, model and effort a new Chat starts with. Chats already open keep their own. Kept on this machine.',
  },
  {
    id: 'chatBackend',
    section: 'claude',
    title: 'Chat backend',
    description: 'What runs a new Chat, and whose Sessions Past Sessions lists: the Agent SDK or T3. Chats already open keep their own. Kept on this machine.',
  },
  {
    id: 'azureCli',
    section: 'azure',
    title: 'Azure CLI',
    description:
      'Work Items in Azure DevOps are synced through the az command and its azure-devops extension, as the account signed in to it. These checks are of this machine; az holds the sign-in, which never goes into a Workspace.',
  },
  {
    id: 'repos',
    section: 'repos',
    title: 'Repos',
    description:
      "The repos this Workspace works on: each checked one shows in the Explorer, on the Board and in search. Folders inside the Workspace are offered; add one from anywhere else, or make a new one, locally or on GitHub. Kept in the Workspace's .project-manager.json.",
  },
  {
    id: 'adoDefaults',
    section: 'workItems',
    title: 'Azure DevOps defaults',
    description: "The organization and project used unless a Repo sets its own. Kept in the Workspace's .project-manager.json.",
  },
  {
    id: 'repoWorkItems',
    section: 'workItems',
    title: 'Work Items by Repo',
    description:
      "Whether each Repo's Work Items are in Azure DevOps, and which of them are pulled, or are Local only: kept in this app and never pushed. Kept in the Workspace's .project-manager.json.",
  },
  {
    id: 'states',
    section: 'states',
    title: 'States',
    description:
      "The States a Work Item can be in, in the order the Active Board's Columns show them. A done State counts as finished: it is never overdue, and counts as done for its Parent. Kept in the Workspace's .project-manager.json.",
  },
  {
    id: 'boardColumns',
    section: 'board',
    title: 'Columns',
    description:
      "The States that get a Column on the Active Board for this Repo. Any other State shows as a Column only while it holds a Work Item the Board shows. Kept in the Workspace's .project-manager.json.",
  },
  {
    id: 'boardFields',
    section: 'board',
    title: 'Fields',
    description:
      "The Custom fields of this Repo's Azure DevOps process that its Board cards and Work Item tables show, in this order. Kept in the Workspace's .project-manager.json.",
    adoOnly: true,
  },
]

/** The settings of `section`, in the order the page shows them. */
export function settingsIn(section: SettingsPageKind): SettingDeclaration[] {
  return SETTINGS.filter((setting) => setting.section === section)
}

/** A setting's description for this platform. */
export function settingDescription(setting: SettingDeclaration, platform: { isMac: boolean }): string {
  return typeof setting.description === 'string' ? setting.description : setting.description(platform)
}

/** Whether a Board page shows the setting: one marked `adoOnly` only for an Azure DevOps Repo. */
export const shownOnBoardPage = (setting: SettingDeclaration, adoRepo: boolean): boolean => !setting.adoOnly || adoRepo
