import type { EditorViewProps, WikiTarget } from '@pm/editor-ui/editor'
import { searchWorkspaceFor } from '../search/searchRequest'
import { messageOf } from '../tabFile'
import { announceChanges } from '../workspaceChanges'

/** The longest title an extracted note takes from its first line. */
const TITLE_LENGTH = 60

/**
 * What a note's right-click menu (Work Item 217) needs from the app: Search for "…" searches
 * the Workspace, and Extract current selection… makes a note of the selection. The app's own
 * entry, New Chat with selection (Work Item 216), comes first, in a group of its own.
 */
export function noteMenu(onProblem: (message: string) => void, onNewChat: () => void): NonNullable<EditorViewProps['contextMenu']> {
  return {
    entries: ({ text }) => [
      {
        group: 'chat',
        item: {
          kind: 'action',
          id: 'new-chat-with-selection',
          label: 'New Chat with selection',
          shortcut: 'app.new-chat-with-selection',
          disabled: text.trim() === '',
          run: onNewChat,
        },
      },
    ],
    onSearch: searchWorkspaceFor,
    onExtract: async (markdown, text) => {
      try {
        return await extractToNote(markdown, text)
      } catch (error) {
        onProblem(`Couldn't extract the selection: ${messageOf(error)}`)
        return null
      }
    },
  }
}

/**
 * A new note in the Workspace root, where New note makes one, holding the
 * Markdown and named after the selection's first line, as Obsidian's
 * Extract current selection names it.
 */
async function extractToNote(markdown: string, text: string): Promise<WikiTarget> {
  const { path } = await window.desktop.notes.create(extractTitle(text))
  if ((await window.desktop.workspace.writeFile(path, `${markdown}\n`, { onlyIfExists: true })) === 'missing') {
    throw new Error(`${path} was gone before the selection could be written to it`)
  }
  // The Explorer and link autocomplete pick it up as they would a note made outside the app.
  announceChanges([path])
  return { path, target: path, title: path.replace(/\.md$/i, '') }
}

/** The first line with text, cut at a word near `TITLE_LENGTH`; the main process takes out what a file name can't hold. */
export function extractTitle(text: string): string {
  const line = text.split('\n').map((l) => l.trim()).find((l) => l !== '') ?? ''
  if (line.length <= TITLE_LENGTH) return line
  const cut = line.slice(0, TITLE_LENGTH)
  const space = cut.lastIndexOf(' ')
  return (space > TITLE_LENGTH / 2 ? cut.slice(0, space) : cut).trimEnd()
}
