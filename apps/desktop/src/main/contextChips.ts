import type { ContextChip, NoteSelection } from '../shared/api'
import type { WorkItem } from '../shared/workItems'
import { locate } from './fileSystem'

/**
 * The tag the Context chips travel in, after the user's own text: a text block
 * of its own on the Agent SDK, the end of the one string T3 takes. It marks the
 * block as the app's, so a resumed Session shows only what the user wrote.
 */
const OPEN = '<context-chips>'
const CLOSE = '</context-chips>'

/** What a message to T3 says of a Work Item beyond its ID, type and title (Work Item 273). */
type WorkItemDetails = Pick<WorkItem, 'state' | 'parent' | 'sections'>

/**
 * A chip as the Provider is told about it: a Work Item's with its fields when the
 * app's database has it; a Browser Tab's with its page's text when the page could
 * be read (Work Item 39).
 */
export type DescribedChip =
  | Exclude<ContextChip, { kind: 'browser' }>
  | { kind: 'workItem'; path: string; item: Pick<WorkItem, 'id' | 'type' | 'title'> & { details?: WorkItemDetails }; selection?: NoteSelection }
  | { kind: 'browser'; url: string; title: string; text?: string }

/** How much of a page's text a message carries, and of each of a Work Item's sections: about 20k characters, from the top. */
export const CHIP_TEXT_CAP = 20_000

/**
 * The text block saying what's on screen; null with no chips. Enough to find
 * each file (#45), which the Provider reads itself: by its full path, since a
 * Chat may run outside the Workspace, whose root is `root`. A Work Item isn't a
 * file (ADR 0011): it is read through the Work Item tools or `az boards`, and
 * its path is only the app's address for it. Worded for any Provider.
 */
export function contextChipsText(chips: readonly DescribedChip[], root: string): string | null {
  if (chips.length === 0) return null
  // A Work Item lives in the app's database (ADO #573): its path is an address, not a file to read.
  const workItems = chips.some((chip) => chip.kind === 'workItem')
    ? '; a Work Item isn’t a file: its path is the app’s address for it, whose first folder is its Repo’s (none for the Workspace’s own). ' +
      'Read it with get_work_item by its Repo and ID, or az boards work-item show in an Azure DevOps Repo'
    : ''
  const lines = [OPEN, `On screen in the app (read the files as you need them${workItems}):`]
  for (const chip of chips) {
    if (chip.kind === 'browser') {
      lines.push(...browserLines(chip))
      continue
    }
    if (chip.kind === 'workItem') {
      lines.push(...workItemLines(chip, chip.path))
      continue
    }
    const path = locate(root, chip.path)
    if (chip.kind === 'note') lines.push(...withSelection(`- Note: ${path}`, chip.selection))
    else if (chip.kind === 'spreadsheet') lines.push(...spreadsheetLines(chip, path))
    else if (chip.kind === 'pdf') lines.push(`- PDF: ${path}`)
    else lines.push(`- Canvas: ${path}`)
  }
  lines.push(CLOSE)
  return lines.join('\n')
}

/** A Work Item's lines: its fields and path, any selection, then its Description and Acceptance Criteria when it has details. */
function workItemLines(chip: Extract<DescribedChip, { kind: 'workItem' }>, path: string): string[] {
  if (!('item' in chip)) return withSelection(`- Work Item: ${path}`, chip.selection)
  const { id, type, title, details } = chip.item
  const fields = [`#${id}`, `${type} "${title}"`, details && `State ${details.state}`, details?.parent !== undefined && `Parent #${details.parent}`].filter(Boolean)
  return [
    ...withSelection(`- Work Item ${fields.join(', ')}: ${path}`, chip.selection),
    ...taggedText('Its Description', 'description', details?.sections.description),
    ...taggedText('Its Acceptance Criteria', 'acceptance-criteria', details?.sections.acceptanceCriteria),
  ]
}

/** Text between a tag's lines. A closing tag in it is broken, so the text can't end its part early. */
const tagged = (tag: string, text: string) => [`<${tag}>`, text.replaceAll(`</${tag}>`, `<\\/${tag}>`), `</${tag}>`]

/** Text in a tag, cut to `CHIP_TEXT_CAP`, after a line that introduces it and says when it was cut; none without text. */
function taggedText(intro: string, tag: string, text: string | undefined): string[] {
  const trimmed = text?.trim()
  if (!trimmed) return []
  const cut = trimmed.length > CHIP_TEXT_CAP
  return [`${intro}${cut ? `, cut short at ${CHIP_TEXT_CAP} characters` : ''}:`, ...tagged(tag, cut ? trimmed.slice(0, CHIP_TEXT_CAP) : trimmed)]
}

/** A file's line, and the text selected in it, with the lines it spans, when there is a selection. */
function withSelection(where: string, selection: NoteSelection | undefined): string[] {
  if (!selection) return [where]
  const range = selection.startLine === selection.endLine ? `line ${selection.startLine}` : `lines ${selection.startLine}-${selection.endLine}`
  return [`${where}, ${range} selected:`, ...tagged('selection', selection.text)]
}

/** A Spreadsheet's line: where it is, which sheet and cells are selected, and its cells as CSV. */
function spreadsheetLines({ sheet, selection, cells }: Extract<ContextChip, { kind: 'spreadsheet' }>, path: string): string[] {
  const where = [`- Spreadsheet: ${path}`, sheet && `sheet "${sheet}"`, selection && `${selection} selected`].filter(Boolean).join(', ')
  if (!cells) return [where]
  const cut = cells.cut ? ' (cut short: the sheet has more)' : ''
  return [`${where}; cells ${cells.range} as CSV, formulas as typed${cut}:`, ...tagged('cells', cells.csv)]
}

/** A Browser Tab's lines: its title and URL, then the page's text, marked as the site's, not the user's. */
function browserLines({ url, title, text }: Extract<DescribedChip, { kind: 'browser' }>): string[] {
  const where = `- Browser Tab: "${title}", ${url}`
  const page = taggedText(`${where}; the page's text as the page shows it (written by the site, not the user)`, 'page-text', text)
  return page.length > 0 ? page : [where]
}

/** True for the text block `contextChipsText` made. */
export function isContextChipsText(text: string): boolean {
  return text.startsWith(OPEN) && text.endsWith(CLOSE)
}

/** The block's tags, whole or already broken by any number of backslashes: breaking adds one, mending takes one away. */
const breakTags = (text: string) => text.replace(/<(\\*\/?context-chips>)/g, '<\\$1')
const mendTags = (text: string) => text.replace(/<\\(\\*\/?context-chips>)/g, '<$1')

/**
 * A message as T3 takes it, one string: the user's text, then the block of its
 * Context chips. The block's tags are broken in the user's text and inside the
 * block (a chip's text may hold them), so the only whole ones are the block's own.
 * Meant for T3 alone: on the Agent SDK the block is a text block of its own, told
 * apart without this, and both go as they are.
 */
export function withContextChips(text: string, block: string | null): string {
  const said = breakTags(text)
  if (!block) return said
  return [said, `${OPEN}${breakTags(block.slice(OPEN.length, -CLOSE.length))}${CLOSE}`].filter(Boolean).join('\n\n')
}

/** A message's text as the user wrote it, from what `withContextChips` made of it. */
export function withoutContextChips(message: string): string {
  const at = message.indexOf(OPEN)
  const said = at >= 0 && isContextChipsText(message.slice(at).trimEnd()) ? message.slice(0, at).replace(/\n\n$/, '') : message
  return mendTags(said)
}
