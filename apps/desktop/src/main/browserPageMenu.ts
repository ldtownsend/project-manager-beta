import { clipboard, Menu, type WebContents } from 'electron'

/** What `context-menu` says about a right-click, as far as `pageMenu` reads it. */
export type MenuParams = Pick<Electron.ContextMenuParams, 'isEditable' | 'selectionText' | 'linkURL'> & {
  editFlags: Pick<Electron.EditFlags, 'canCut' | 'canCopy' | 'canPaste' | 'canSelectAll'>
}

export type PageMenuAction = 'cut' | 'copy' | 'paste' | 'selectAll' | 'copyLink' | 'inspect'
export type PageMenuItem = { action: PageMenuAction; label: string; enabled: boolean } | { separator: true }

/**
 * The menu a right-click opens in a Browser Tab's page (Work Item 33): a
 * `<webview>` has none of its own. Copying a link, editing a text field or
 * copying selected text, as the page allows, and always Inspect, which opens
 * the page's DevTools (not the app's).
 */
export function pageMenu({ isEditable, selectionText, linkURL, editFlags }: MenuParams): PageMenuItem[] {
  const groups: PageMenuItem[][] = []
  if (linkURL) groups.push([{ action: 'copyLink', label: 'Copy Link Address', enabled: true }])
  if (isEditable) {
    groups.push([
      { action: 'cut', label: 'Cut', enabled: editFlags.canCut },
      { action: 'copy', label: 'Copy', enabled: editFlags.canCopy },
      { action: 'paste', label: 'Paste', enabled: editFlags.canPaste },
      { action: 'selectAll', label: 'Select All', enabled: editFlags.canSelectAll },
    ])
  } else if (selectionText.trim() !== '') {
    groups.push([{ action: 'copy', label: 'Copy', enabled: true }])
  }
  groups.push([{ action: 'inspect', label: 'Inspect', enabled: true }])
  return groups.flatMap((group, index) => (index === 0 ? group : [{ separator: true } as const, ...group]))
}

/**
 * Opens `pageMenu` at the right-click. Inspect opens the page's DevTools in a
 * window of their own (a `<webview>` has no room to dock them), at the element clicked.
 */
export function showPageMenu(guest: WebContents, params: Electron.ContextMenuParams, inBackground: boolean): void {
  const run: Record<PageMenuAction, () => void> = {
    cut: () => guest.cut(),
    copy: () => guest.copy(),
    paste: () => guest.paste(),
    selectAll: () => guest.selectAll(),
    copyLink: () => clipboard.writeText(params.linkURL),
    inspect: () => {
      if (!guest.isDevToolsOpened()) guest.openDevTools({ mode: 'detach', activate: !inBackground })
      guest.inspectElement(params.x, params.y)
    },
  }
  const menu = Menu.buildFromTemplate(
    pageMenu(params).map((item) => ('separator' in item ? { type: 'separator' } : { label: item.label, enabled: item.enabled, click: run[item.action] })),
  )
  menu.popup()
}
