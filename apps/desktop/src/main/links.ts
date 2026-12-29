import { realpath, stat } from 'node:fs/promises'
import { isAbsolute, posix, relative, sep } from 'node:path'
import type { ChatBackendId, LinkTarget, LinkTargetKind } from '../shared/api'
import { filesIn } from '../shared/tree'
import { workItemRepoOf } from '../shared/workItems'
import { AGENT_WORKSPACE_MOUNT, mountsOf, pathInside, realPath, workspaceRelative } from './fileSystem'
import { INSTRUCTION_FILES } from './t3/t3Projects'
import { findRepos, readWorkspaceSettings, repoOfPath } from './repos'
import { buildTree, classify, NO_REPOS, repoPredicate, type BuildTreeOptions, type IsRepo } from './workspaceTree'

// Wiki links: `[[path]]`, `[[path|alias]]`, `[[path#heading]]`. What's stored
// is the Workspace-relative path with its extension (#11); shorter forms still
// resolve. This module is the one place that parses and resolves them, so the
// rename and move rewriting (#34, #36) reuses it rather than repeating it.

const IMAGE_EXTENSIONS = /\.(png|jpe?g|gif|webp|svg|bmp|avif)$/i

/** What a Workspace-relative path is as a link target, and so which module opens it. `isRepo` as for `classify`. */
export function classifyLinkTarget(path: string, isRepo: IsRepo = NO_REPOS): LinkTargetKind {
  if (IMAGE_EXTENSIONS.test(path)) return 'image'
  return classify(path, isRepo) ?? 'other'
}

/** The options with the Workspace's Repos found, so one resolve probes them once. */
async function withRepos(root: string, options: BuildTreeOptions): Promise<BuildTreeOptions & { isRepo: IsRepo }> {
  return { ...options, isRepo: options.isRepo ?? (await repoPredicate(root, options)) }
}


/** One `[[…]]` in some Markdown text, with where it sits. */
export interface WikiLinkMatch {
  /** Offsets of the whole `[[…]]` in the text (end exclusive). */
  start: number
  end: number
  /** The path as written, without `#heading` or alias. */
  path: string
  heading: string | null
  alias: string | null
}

const WIKI_LINK = /\[\[([^\]\n]+)\]\]/g

/** The parts of what's between `[[` and `]]`: `path#heading|alias`. */
export function parseWikiTarget(inner: string): Pick<WikiLinkMatch, 'path' | 'heading' | 'alias'> {
  const bar = inner.indexOf('|')
  const target = bar === -1 ? inner : inner.slice(0, bar)
  const alias = bar === -1 ? null : inner.slice(bar + 1)
  const hash = target.indexOf('#')
  return {
    path: (hash === -1 ? target : target.slice(0, hash)).trim(),
    heading: hash === -1 ? null : target.slice(hash + 1),
    alias,
  }
}

/** Every wiki link in a Markdown text, in order. `![[…]]` is an ordinary link: there are no embeds. */
export function wikiLinksIn(text: string): WikiLinkMatch[] {
  return [...text.matchAll(WIKI_LINK)].map((match) => ({
    start: match.index,
    end: match.index + match[0].length,
    ...parseWikiTarget(match[1] ?? ''),
  }))
}

/** A target as the editor or a caller hands it over: bare, or a whole `[[…]]` (with or without `!`). */
function targetPath(target: string): string {
  const whole = /^!?\[\[(.*)\]\]$/.exec(target.trim())
  const { path } = parseWikiTarget(whole ? (whole[1] ?? '') : target)
  return path.replaceAll('\\', '/').replace(/^(\.\/)+/, '')
}

const depth = (path: string) => path.split('/').length

/** The window's Work Items; null when none are given or the database is unavailable. */
const loadItems = (items: BuildTreeOptions['items']) => (typeof items === 'function' ? items() : Promise.resolve(items ?? null))

/**
 * Everything a wiki link is meant to point at: Work Items from the database, and
 * notes, canvases and images, under the Explorer's hide rules, in the Workspace
 * and in each Repo under that Repo's own rules, since the home repo's
 * `.gitignore` lists the Repos (Work Item 206). Nearest the root first, then by path, which is the
 * order a short link's stem match takes.
 */
export async function linkTargets(root: string, options: BuildTreeOptions = {}): Promise<LinkTarget[]> {
  const kindOf = (path: string, isRepo: IsRepo) => {
    const kind = classifyLinkTarget(path, isRepo)
    return kind === 'other' ? null : kind
  }
  const settings = options.settings ?? (await readWorkspaceSettings(root, options))
  const repos = await findRepos(root, { ...options, settings })
  const tree = { ...options, settings, classify: kindOf }
  const trees = await Promise.all([buildTree(root, tree), ...repos.map((repo) => buildTree(root, { ...tree, from: repo.path }))])
  const byPath = new Map<string, LinkTarget>()
  const store = await loadItems(options.items)
  for (const item of store?.list() ?? []) byPath.set(item.path, { path: item.path, kind: 'workItem' })
  // A `work-items/*.md` file left on disk is no Work Item: only the database's are offered.
  for (const file of trees.flatMap(filesIn)) if (file.kind !== 'workItem') byPath.set(file.path, { path: file.path, kind: file.kind as LinkTargetKind })
  return [...byPath.values()]
    .sort((a, b) => depth(a.path) - depth(b.path) || (a.path < b.path ? -1 : a.path > b.path ? 1 : 0))
}

async function isFile(root: string, path: string): Promise<boolean> {
  try {
    return (await stat(pathInside(root, path))).isFile()
  } catch {
    return false
  }
}

const fileName = (path: string) => path.split('/').pop() ?? path
const stem = (name: string) => name.replace(/\.[^.]*$/, '')

/**
 * What a wiki link opens, or null when nothing matches. In order (#11): a
 * Work Item's path (`work-items/<id>-<slug>.md`, its current slug or one it has
 * had, and nothing else matches such a path); else the exact file path; the
 * path with `.md` added; then the first link target whose name or stem is the
 * link's last segment; last, a bare ID (`[[12]]`) is the Work Item with that ID in the Repo of
 * `from`, the linking file (Work Item 65). `#heading` and any alias are
 * ignored. Never leaves the Workspace.
 */
export async function resolveWikiLink(
  root: string,
  target: string,
  treeOptions: BuildTreeOptions = {},
  from?: string,
): Promise<LinkTarget | null> {
  const path = targetPath(target)
  if (!path) return null
  const options = await withRepos(root, treeOptions)
  const found = (p: string): LinkTarget => ({ path: p, kind: classifyLinkTarget(p, options.isRepo) })

  const withMd = /\.md$/i.test(path) ? path : `${path}.md`
  if (found(withMd).kind === 'workItem') {
    const item = await workItemById(root, withMd, options)
    return item ? found(item) : null
  }
  if (await isFile(root, path)) return found(path)
  if (withMd !== path && (await isFile(root, withMd))) return found(withMd)

  const last = fileName(path)
  const match = (await linkTargets(root, options)).find((file) => {
    const name = fileName(file.path)
    return name === last || stem(name) === last
  })
  if (match) return match

  if (!/^-?\d+$/.test(path)) return null
  // The linking file's Repo; in a worktree, its Repo's, since the worktree's work-items/ copy isn't on the Board.
  const repo = from ? repoOfPath(await findRepos(root, options), from) : ''
  const byId = await workItemPathById(Number(path), options, repo)
  return byId ? found(byId) : null
}

/**
 * The folders, absolute, that a Chat's paths may be under: the Workspace, its outside Repos and the app's own
 * mounts, each as given and by its real path, since tools report either.
 */
export async function chatFolders(root: string): Promise<string[]> {
  const folders = [root, ...mountsOf(root).values()]
  return [...new Set([...folders, ...(await Promise.all(folders.map(realPath)))])]
}

/** A relative path as a file of the Agent Workspace, which a Chat at the Workspace root on T3 runs in (ADR 0010). */
function inAgentWorkspace(root: string, path: string): string[] {
  const inside = posix.normalize(path)
  return mountsOf(root).has(AGENT_WORKSPACE_MOUNT) && !inside.startsWith('..') ? [posix.join(AGENT_WORKSPACE_MOUNT, inside)] : []
}

/**
 * The file a path Claude mentioned points at (#44): absolute inside the
 * Workspace (by its path as opened or its real path, as tools may report
 * either) or relative, with any `:line[:column]` dropped. A relative path is
 * read from `folder`, the Chat's Workspace-relative cwd, first, since a Repo's
 * claude writes paths from there, then from the Workspace root, and for a root
 * Chat on T3 (`backend`, the Chat's own) from its Agent Workspace, where such a
 * Chat runs and an Agent SDK one doesn't. Null unless it's a file in the Workspace or
 * its Agent Workspace. An instruction file the app writes stands for the
 * Workspace's own of that name: an edit of the copy would be lost.
 */
export async function resolveFilePath(
  root: string,
  mentioned: string,
  {
    folder = '',
    backend,
    generated,
    items,
  }: { folder?: string; backend?: ChatBackendId; generated(file: string): Promise<boolean>; items?: BuildTreeOptions['items'] },
): Promise<LinkTarget | null> {
  const path = mentioned.trim().replace(/(:\d+){1,2}$/, '')
  if (!path) return null
  const relativePath = path.split(sep).join('/')
  // An absolute path may be in the Workspace or in a Repo mounted from elsewhere (Work Item 139).
  const candidates = isAbsolute(path)
    ? [(await workspaceRelative(root, path)) ?? '']
    : [...(folder ? [posix.join(folder, relativePath)] : []), posix.normalize(relativePath), ...(backend === 't3' && folder === '' ? inAgentWorkspace(root, relativePath) : [])]
  for (const candidate of candidates) {
    let inside = candidate.split(sep).join('/').replace(/^(\.\/)+/, '')
    if (workItemRepoOf(inside) !== null) {
      const item = await workItemById(root, inside, await withRepos(root, { items }))
      if (item) return { path: item, kind: 'workItem' }
      if (classifyLinkTarget(inside, await repoPredicate(root)) === 'workItem') continue
    }
    if (inside && !inside.startsWith('../') && !isAbsolute(inside) && (await isFile(root, inside))) {
      if (await generated(pathInside(root, inside))) {
        inside = INSTRUCTION_FILES.find((name) => name.toLowerCase() === fileName(inside).toLowerCase())!
        if (!(await isFile(root, inside))) return null
      }
      return { path: inside, kind: classifyLinkTarget(inside, await repoPredicate(root)) }
    }
  }
  return null
}

/**
 * `work-items/42-old-slug.md` → the current path of Work Item #42 when that
 * slug matches its current title or a recorded historical/imported slug
 * (preventing a link to a legacy file from resolving to an unrelated item that
 * shares the ID); likewise in a Repo's `work-items/`.
 */
async function workItemById(root: string, path: string, options: BuildTreeOptions & { isRepo: IsRepo }): Promise<string | null> {
  const repo = workItemRepoOf(path)
  if (repo === null || (repo !== '' && !options.isRepo(repo))) return null
  const match = /^(-?\d+)-([^/]*)\.md$/i.exec(fileName(path))
  if (!match) return null
  return (await loadItems(options.items))?.resolveSlug(repo, Number(match[1]), match[2]!) ?? null
}

/** The path of the Work Item with this ID in a Repo (the home repo's by default), or null if there's none. */
export async function workItemPathById(id: number, options: BuildTreeOptions = {}, repo = ''): Promise<string | null> {
  return (await loadItems(options.items))?.get(repo, id)?.path ?? null
}

/** One move a rewrite follows: a file or folder from one Workspace-relative path to another. */
export interface PathMove {
  from: string
  to: string
}

/**
 * Where a path link to `from` points once `from` has moved to `to`, or null
 * when the link isn't a path link to it. A path link is the exact
 * Workspace-relative path, or (for a `.md` file) that path without `.md`; its
 * form is kept. A link into a moved folder (a note's `.assets`) follows the
 * folder. Short names and `#heading`-only links never named the path, so they
 * are left alone.
 */
function movedLinkPath(path: string, { from, to }: PathMove): string | null {
  const normal = path.replaceAll('\\', '/').replace(/^(\.\/)+/, '')
  if (normal === from) return to
  const md = /\.md$/i
  if (md.test(from) && md.test(to) && normal === from.replace(md, '')) return to.replace(md, '')
  if (normal.startsWith(`${from}/`)) return `${to}${normal.slice(from.length)}`
  return null
}

/**
 * The text with every path wiki link to a moved file or folder pointing at its
 * new path, each link's `#heading` and alias kept. The same string comes back
 * when nothing in it linked there.
 */
export function rewriteWikiLinks(text: string, moves: PathMove[]): string {
  let out = ''
  let at = 0
  for (const link of wikiLinksIn(text)) {
    const moved = moves.map((move) => movedLinkPath(link.path, move)).find((path) => path !== null)
    if (moved === undefined) continue
    const heading = link.heading === null ? '' : `#${link.heading}`
    const alias = link.alias === null ? '' : `|${link.alias}`
    out += `${text.slice(at, link.start)}[[${moved}${heading}${alias}]]`
    at = link.end
  }
  return at === 0 ? text : out + text.slice(at)
}
