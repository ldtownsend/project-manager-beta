import type { DockviewApi } from 'dockview-react'
import type { NoteSelection } from '../../../shared/api'
import { newChatItem, type FileItem } from '../shell/items'
import { openItem } from '../shell/tabs'

/** Text selected in a Note, Repo file or Work Item that a new Chat starts with (Work Item 216). */
export interface SelectionChip {
  item: FileItem & { kind: 'note' | 'workItem' }
  selection: NoteSelection
}

/**
 * Chips a new Chat starts with, by its id, until it sends them or they are
 * removed. Kept here, not in the tab's params, so a restored layout never
 * brings back a selection from another day.
 */
const starting = new Map<string, SelectionChip[]>()

/** Opens a new Chat in `cwd` with the selection as its Context chip. */
export function openChatWithSelection(api: DockviewApi, cwd: string, chip: SelectionChip) {
  const item = newChatItem(undefined, cwd)
  starting.set(item.id, [chip])
  openItem(api, item)
}

/** The chips the Chat `chatId` was opened with, if any. */
export function startChipsOf(chatId: string): SelectionChip[] {
  return starting.get(chatId) ?? []
}

/** The Chat has sent or removed the chips it started with. */
export function forgetStartChips(chatId: string) {
  starting.delete(chatId)
}
