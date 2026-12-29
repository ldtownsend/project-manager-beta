import { threeWayMerge } from './threeWayMerge'

/**
 * What a file's tab holds: a note's or Work Item's text, which can be merged,
 * or only whether a canvas has strokes not yet saved, since Excalidraw's
 * reconcile can lose deletions (#21).
 */
export type Editing = { text: string } | { dirty: boolean }

/**
 * What the tab does about the file's new text on disk:
 * - `unchanged`: it's what the tab last saved or read; nothing to do.
 * - `conflict`: unsaved edits and the change can't be put together, so
 *   autosave pauses behind the Changed on disk banner.
 * - `follow`: the disk's text is now the saved text; `show` is what the
 *   editor turns into, as one undoable step, and `save` writes it back
 *   because it holds unsaved edits merged with the change.
 */
export type OutsideChange = { kind: 'unchanged' } | { kind: 'conflict' } | { kind: 'follow'; show?: string; save?: boolean }

/** The one rule for outside changes to an open file (#32). */
export function outsideChange(saved: string, editing: Editing, disk: string): OutsideChange {
  if ('dirty' in editing) {
    if (disk === saved) return { kind: 'unchanged' }
    return editing.dirty ? { kind: 'conflict' } : { kind: 'follow', show: disk, save: false }
  }
  const merged = threeWayMerge(saved, editing.text, disk)
  if (merged.status === 'conflict') return { kind: 'conflict' }
  if (merged.text === editing.text) return { kind: 'follow' }
  return { kind: 'follow', show: merged.text, save: merged.text !== disk }
}
