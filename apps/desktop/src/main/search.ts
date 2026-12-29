import { stat } from 'node:fs/promises'
import type { SearchFile, SearchOptions, SearchResults, TreeFile } from '../shared/api'
import { filesIn } from '../shared/tree'
import { findMatchesInMarkdown, findMatchesInPlainText, isSearchable, matchOnLine, SEARCH_MAX_FILE_BYTES, stripInlineMarkdown, type SearchMatch } from '../shared/search'
import { countTags, parseTagQuery, tagMatches, tagsInMarkdown, type TagCount, type TagOccurrence } from '../shared/tags'
import { frontMatterValue, isDoneState, statesFor, workItemRepoOf, type State, type StateSources, type WorkItemType } from '../shared/workItems'
import { DEFAULT_READ_TIMEOUT_MS, nodeFs, pathInside, withTimeout } from './fileSystem'
import { findRepos, readWorkspaceSettings } from './repos'
import { editorText } from './sqliteWorkItems'
import { buildTree, type BuildTreeOptions } from './workspaceTree'

const DEFAULT_MAX_FILES = 200
/** Files read at once: enough to hide each read's latency, few enough not to swamp a cloud-synced folder. */
const CONCURRENCY = 8

/** The text elements of an Excalidraw scene; none when the text isn't one. */
function canvasTexts(text: string): { id: string; text: string }[] {
  let scene: unknown
  try {
    scene = JSON.parse(text)
  } catch {
    return []
  }
  const elements = (scene as { elements?: unknown })?.elements
  if (!Array.isArray(elements)) return []
  return elements.flatMap((element: Record<string, unknown>) => {
    if (element?.type !== 'text' || element.isDeleted === true || typeof element.id !== 'string') return []
    // `text` holds Excalidraw's wrapped lines; `originalText` what was typed.
    const typed = typeof element.originalText === 'string' ? element.originalText : element.text
    return typeof typed === 'string' ? [{ id: element.id, text: typed }] : []
  })
}

function canvasMatches(text: string, query: string, max: number): SearchMatch[] {
  const matches: SearchMatch[] = []
  for (const element of canvasTexts(text)) {
    if (matches.length >= max) break
    for (const match of findMatchesInPlainText(element.text, query, max - matches.length)) {
      matches.push({ ...match, elementId: element.id })
    }
  }
  return matches
}

const nameOf = (path: string) => path.split('/').pop()!.replace(/\.(md|excalidraw)$/i, '')

/** A Work Item's heading, State and whether that State is done, from its text as its tab shows it. */
function workItemHeading(path: string, text: string, states: StateSources): { title: string; state: State; done: boolean } {
  const value = frontMatterValue(text, 'state')
  const state = typeof value === 'string' ? value : ''
  return {
    title: `#${frontMatterValue(text, 'id')} ${frontMatterValue(text, 'title')}`,
    state,
    done: isDoneState(statesFor(states, workItemRepoOf(path) ?? '', frontMatterValue(text, 'type') as WorkItemType), state),
  }
}

/** The line (1-based) of a Work Item's frontmatter `state:`, which Search doesn't match on (Work Item 227); null without one. */
function stateLine(text: string): number | null {
  const lines = text.split('\n').map((line) => line.replace(/\r$/, ''))
  if (lines[0] !== '---') return null
  for (let index = 1; index < lines.length && lines[index] !== '---'; index++) {
    if (/^state\s*:/.test(lines[index]!)) return index + 1
  }
  return null
}

/** Every file the Explorer would show, the home repo's and then each Repo's that isn't under it. */
async function workspaceFiles(root: string, treeOptions: BuildTreeOptions): Promise<TreeFile[]> {
  // The Workspace's own tree, then each Repo's (Work Item 139): a Repo outside the Workspace, or one the
  // home .gitignore hides, isn't under the root, so its files are searched through its own tree.
  const settings = treeOptions.settings ?? (await readWorkspaceSettings(root, treeOptions))
  const home = await buildTree(root, { ...treeOptions, settings })
  const seen = new Set(filesIn(home).map((file) => file.path))
  const repos = await findRepos(root, { ...treeOptions, settings })
  const repoTrees = await Promise.all(repos.map((repo) => buildTree(root, { ...treeOptions, settings, from: repo.path }).catch(() => null)))
  return [...filesIn(home), ...repoTrees.flatMap((tree) => (tree ? filesIn(tree).filter((file) => !seen.has(file.path)) : []))]
}

async function loadItems(items: BuildTreeOptions['items']) {
  return typeof items === 'function' ? items() : (items ?? null)
}

/** Reads `files` a few at a time with `read`; one that vanished or can't be read in time is skipped. */
async function readEach(
  root: string,
  files: TreeFile[],
  treeOptions: BuildTreeOptions,
  read: (file: TreeFile, text: string, modified: number) => void,
  store: Awaited<ReturnType<typeof loadItems>>,
): Promise<void> {
  // Work Items come from the database; a `work-items/*.md` file left on disk is none.
  files = files.filter(file => file.kind !== 'workItem')
  for (const item of store?.list() ?? []) {
    read({ kind: 'workItem', path: item.path, name: nameOf(item.path) }, editorText(item), Date.parse(item.updated ?? '') || 0)
  }
  const readFile = treeOptions.fs?.readFile ?? nodeFs.readFile
  const timeoutMs = treeOptions.readTimeoutMs ?? DEFAULT_READ_TIMEOUT_MS
  async function readOne(file: TreeFile) {
    const full = pathInside(root, file.path)
    const stats = await stat(full)
    if (!stats.isFile() || stats.size > SEARCH_MAX_FILE_BYTES) return
    const text = (await withTimeout(readFile(full, 'utf8'), timeoutMs, file.path)).toString()
    read(file, text, stats.mtimeMs)
  }
  let next = 0
  async function worker() {
    while (next < files.length) {
      const file = files[next++]!
      await readOne(file).catch(() => {})
    }
  }
  await Promise.all(Array.from({ length: CONCURRENCY }, worker))
}

/** Notes and Work Items: the files with tags (Work Item 212). */
const hasTags = (file: TreeFile) => file.kind === 'note' || file.kind === 'workItem'

/** A match on each line where one of a file's tags is under `wanted`, the tag marked in the excerpt. */
function tagLineMatches(text: string, occurrences: TagOccurrence[], wanted: string, max: number): SearchMatch[] {
  const lines = text.split('\n')
  const matches: SearchMatch[] = []
  for (const { tag, line, frontmatter } of occurrences) {
    if (matches.length >= max) break
    if (!tagMatches(tag, wanted) || matches.some((m) => m.line === line)) continue
    const shown = stripInlineMarkdown((lines[line - 1] ?? '').replace(/\r$/, ''))
    const match = matchOnLine(shown, frontmatter ? tag.toLowerCase() : `#${tag.toLowerCase()}`, line)
    if (match) matches.push(match)
  }
  return matches
}

/**
 * Searches a Workspace's notes, Work Items and canvas text, the home repo's
 * and every Repo's. It scans every file the Explorer would show on each
 * call, with no index; an index can replace this one function later.
 * `tag:name` keeps to Notes and Work Items with that tag or one nested under
 * it (Work Item 212); with no other text, each tagged line is a match.
 */
export async function searchWorkspace(
  root: string,
  query: string,
  options: SearchOptions,
  treeOptions: BuildTreeOptions,
): Promise<SearchResults> {
  const { tags, text: rest } = parseTagQuery(query)
  const textQuery = tags.length > 0 ? rest : query
  if (tags.length === 0 ? !isSearchable(query) : rest !== '' && !isSearchable(rest)) return { files: [], moreFiles: false }
  const maxMatches = options.maxMatchesPerFile ?? Infinity
  const settings = treeOptions.settings ?? (await readWorkspaceSettings(root, treeOptions))
  const store = await loadItems(treeOptions.items)
  const candidates = (await workspaceFiles(root, { ...treeOptions, settings })).filter((file) =>
    // A PDF is shown, never read as text; a Spreadsheet's tab doesn't open at a match.
    tags.length > 0 ? hasTags(file) : file.kind !== 'pdf' && file.kind !== 'spreadsheet',
  )
  const found: SearchFile[] = []

  await readEach(root, candidates, treeOptions, (file, text, modified) => {
    let matches: SearchMatch[]
    // A Work Item's State is a name, not its text: searching for it doesn't find the Work Item.
    const skipped = file.kind === 'workItem' ? stateLine(text) : null
    // One more than wanted, in case the State's line is one of them.
    const wanted = skipped === null ? maxMatches : maxMatches + 1
    if (tags.length > 0) {
      const occurrences = tagsInMarkdown(text)
      if (!tags.every((wanted) => occurrences.some(({ tag }) => tagMatches(tag, wanted)))) return
      matches = textQuery === '' ? tagLineMatches(text, occurrences, tags[0]!, maxMatches) : findMatchesInMarkdown(text, textQuery, wanted)
    } else {
      matches = file.kind === 'canvas' ? canvasMatches(text, textQuery, maxMatches) : findMatchesInMarkdown(text, textQuery, wanted)
    }
    if (skipped !== null) matches = matches.filter((match) => match.line !== skipped).slice(0, maxMatches)
    if (matches.length === 0) return
    // A Work Item is only ever read from `store`.
    const heading = file.kind === 'workItem' ? workItemHeading(file.path, text, store!.states) : { title: nameOf(file.path) }
    found.push({ kind: file.kind, path: file.path, ...heading, modified, matches })
  }, store)

  found.sort((a, b) => b.modified - a.modified || a.path.localeCompare(b.path))
  const maxFiles = options.maxFiles ?? DEFAULT_MAX_FILES
  return { files: found.slice(0, maxFiles), moreFiles: found.length > maxFiles }
}

/** Every tag in the Workspace's Notes and Work Items, with how many have each (Work Item 212); sorted by name. */
export async function workspaceTags(root: string, treeOptions: BuildTreeOptions): Promise<TagCount[]> {
  const files = (await workspaceFiles(root, treeOptions)).filter(hasTags)
  const perFile: TagOccurrence[][] = []
  await readEach(root, files, treeOptions, (_, text) => perFile.push(tagsInMarkdown(text)), await loadItems(treeOptions.items))
  return countTags(perFile)
}
