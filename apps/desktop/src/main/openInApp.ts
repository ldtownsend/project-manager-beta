import type { OpenInAppArgs, WindowToolCaller } from '../shared/appPlugin'
import type { OpenInAppItem } from '../shared/api'
import { isBrowsableUrl } from '../shared/browser'
import { resolveWikiLink, workItemPathById } from './links'
import { findRepos, repoOfPath } from './repos'
import type { BuildTreeOptions } from './workspaceTree'

/**
 * What an `open_in_app` call (#47) opens in a Workspace: a note, Work Item,
 * canvas, PDF or Spreadsheet, found as a wiki link is, the Board, or a web
 * page in a Browser Tab (Work Item 38). Throws, with a message for
 * Claude, when there's nothing it can open.
 */
export async function openInAppItem(
  root: string,
  args: OpenInAppArgs,
  options: BuildTreeOptions = {},
  caller: WindowToolCaller = { folder: '' },
): Promise<OpenInAppItem> {
  const given = [args.path !== undefined, args.workItem !== undefined, args.board === true, args.url !== undefined].filter(Boolean).length
  if (given !== 1) throw new Error('Give exactly one of path, workItem, board and url.')
  if (args.board) return { kind: 'board' }
  if (args.url !== undefined) return { kind: 'browser', url: webPage(args.url) }
  if (args.repo !== undefined && args.workItem === undefined) throw new Error('Give repo only with workItem.')
  if (args.workItem !== undefined) {
    // IDs are per Repo: the one asked for, else the caller's own (a worktree's is its Repo's).
    const repos = await findRepos(root, options)
    if (args.repo && !repos.some((r) => r.path === args.repo)) throw new Error(`${args.repo} is not a Repo in this Workspace.`)
    const repo = args.repo ?? repoOfPath(repos, caller.folder)
    const path = await workItemPathById(args.workItem, options, repo)
    if (!path) throw new Error(repo ? `No Work Item #${args.workItem} in ${repo}.` : `No Work Item #${args.workItem} in this Workspace.`)
    return { kind: 'workItem', path }
  }
  const found = await resolveWikiLink(root, args.path!, options)
  if (!found) throw new Error(`No note, Work Item, canvas, PDF or Spreadsheet matches ${args.path}.`)
  if (found.kind === 'image' || found.kind === 'other') {
    throw new Error(`${found.path} isn't one the app opens: it opens only notes, Work Items, canvases, PDFs and Spreadsheets.`)
  }
  return { kind: found.kind, path: found.path }
}

/** `url` as a Browser Tab loads it: an http or https URL, nothing else. */
function webPage(url: string): string {
  let parsed: URL
  try {
    parsed = new URL(url)
  } catch {
    throw new Error(`${url} isn't a URL. Give a full web address, such as https://example.com.`)
  }
  if (!isBrowsableUrl(parsed.href)) throw new Error(`${url} isn't a web page: a Browser Tab opens only web pages (http and https).`)
  return parsed.href
}

/** What Claude is told once the window has been asked to open it. */
export function openedReply(item: OpenInAppItem) {
  return { opened: item.kind === 'board' ? 'Board' : item.kind === 'browser' ? item.url : item.path }
}
