import { useEffect, useRef } from 'react'
import type { NoteSelection, SheetCells } from '../../shared/api'

/**
 * What an open editor offers a Chat message (#45): its pending save, so
 * Claude reads what's on screen; for a note, the text selected in it; for a
 * Spreadsheet, the sheet and cells selected in it; for a Browser Tab, its page.
 */
export interface OnScreenView {
  /** Saves what autosave hasn't yet; resolves once written. */
  flush(): Promise<void>
  selection?(): NoteSelection | null
  spreadsheet?(): SpreadsheetOnScreen | null
  browserPage?(): BrowserPageOnScreen | null
}

/**
 * The page a Browser Tab shows (Work Item 39): its URL, title, and its guest's
 * webContents id, from which the main process reads the page's text.
 */
export interface BrowserPageOnScreen {
  url: string
  title: string
  guestId?: number
}

/** What a Spreadsheet shows: its selected sheet, the selected range (`B2:D4`, or `B2`) and the cells a message carries. */
export interface SpreadsheetOnScreen {
  sheet: string
  selection: string
  cells: SheetCells
}

/** The open editors, by the id of the tab holding each. */
const views = new Map<string, OnScreenView>()

/** Offers an editor's pending save and selection to Chat messages while its tab is open. */
export function useOnScreenView(panelId: string, view: OnScreenView) {
  const latest = useRef(view)
  useEffect(() => {
    latest.current = view
  })
  useEffect(() => {
    const entry: OnScreenView = {
      flush: () => latest.current.flush(),
      selection: () => latest.current.selection?.() ?? null,
      spreadsheet: () => latest.current.spreadsheet?.() ?? null,
      browserPage: () => latest.current.browserPage?.() ?? null,
    }
    views.set(panelId, entry)
    return () => {
      if (views.get(panelId) === entry) views.delete(panelId)
    }
  }, [panelId])
}

/** Saves every open editor's pending edits. A failed save shows in its tab; the message goes anyway. */
export async function flushPendingSaves(): Promise<void> {
  await Promise.allSettled([...views.values()].map((view) => view.flush()))
}

/** The text selected in the note in tab `panelId`, if any. */
export function selectionIn(panelId: string): NoteSelection | null {
  return views.get(panelId)?.selection?.() ?? null
}

/** The sheet and cells selected in the Spreadsheet in tab `panelId`, if one is open there. */
export function spreadsheetIn(panelId: string): SpreadsheetOnScreen | null {
  return views.get(panelId)?.spreadsheet?.() ?? null
}

/** The page in the Browser Tab in tab `panelId`, once it has one. */
export function browserPageIn(panelId: string): BrowserPageOnScreen | null {
  return views.get(panelId)?.browserPage?.() ?? null
}
