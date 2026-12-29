// The two generated blocks that follow the checked Repos (Work Item 138,
// docs/specs/home-repo.md): the pointer lines in the home repo's AGENTS.md
// and the ignore lines in its `.gitignore`. Only the text between the markers
// is ever written; the rest of each file is kept byte for byte. Plain Node, and
// pure apart from `syncRepoBlocks`, which reads and writes through what it is given.

import type { GeneratedBlockWrite } from '../shared/api'

/** The files that hold a generated block, by Workspace-relative path. */
export const AGENTS_FILE = 'AGENTS.md'
export const GITIGNORE_FILE = '.gitignore'

export interface BlockMarkers {
  open: string
  close: string
}

/** The AGENTS.md block: one pointer line per checked Repo, in the form Work Item 68 set. */
export const AGENTS_MARKERS: BlockMarkers = { open: '<!-- project-manager:repos -->', close: '<!-- /project-manager:repos -->' }
/** The `.gitignore` block: one `/<name>/` line per checked Repo inside the Workspace. */
export const GITIGNORE_MARKERS: BlockMarkers = { open: '# project-manager:repos', close: '# /project-manager:repos' }

/** What the blocks say about one checked Repo. */
export interface PointerRepo {
  name: string
  /** Its one-line description; `''` when none. */
  about: string
  /** Its path as the pointer line gives it: the folder name inside the Workspace, or an added folder's path as the file gives it. */
  path: string
  /** Its `origin` remote URL, or null when it has none. */
  remote: string | null
  /** Its `.gitignore` line, `/<folder>/`, when the Repo sits inside the Workspace; null for one elsewhere on disk. */
  ignore: string | null
}

/** `<name> (<about>): <path>. Clone from <remote> if missing.`, each part left out when the Repo has none. */
export function pointerLine(repo: PointerRepo): string {
  const about = repo.about ? ` (${repo.about})` : ''
  const clone = repo.remote ? ` Clone from ${repo.remote} if missing.` : ''
  return `${repo.name}${about}: ${repo.path}.${clone}`
}

/** The `url` of `[remote "origin"]` in a git config's text, or null when there is none. */
export function originUrl(config: string): string | null {
  let inOrigin = false
  for (const raw of config.split(/\r?\n/)) {
    const line = raw.trim()
    if (line.startsWith('[')) {
      inOrigin = /^\[remote\s+"origin"\]$/i.test(line)
      continue
    }
    if (!inOrigin) continue
    const match = /^url\s*=\s*(.+)$/.exec(line)
    if (match) return match[1]!.trim()
  }
  return null
}

/** The block as it is written: the markers around one line per entry, an empty block when there are none. */
const block = (markers: BlockMarkers, lines: readonly string[]) => `${markers.open}\n${lines.map((line) => `${line}\n`).join('')}${markers.close}`

/**
 * A file's text (null for no file) with its generated block set to `lines`.
 * Text between the markers is replaced and nothing outside them changes. A
 * file without both markers gets the block added at its end, after one blank
 * line, and `added` says so; a missing file is created holding the block.
 */
export function withBlock(text: string | null, markers: BlockMarkers, lines: readonly string[]): { text: string; added: 'appended' | 'created' | null } {
  const content = block(markers, lines)
  if (text === null) return { text: `${content}\n`, added: 'created' }
  const open = text.indexOf(markers.open)
  const close = open === -1 ? -1 : text.indexOf(markers.close, open + markers.open.length)
  if (open !== -1 && close !== -1) return { text: `${text.slice(0, open)}${content}${text.slice(close + markers.close.length)}`, added: null }
  const before = text === '' ? '' : text.endsWith('\n') ? `${text}\n` : `${text}\n\n`
  return { text: `${before}${content}\n`, added: 'appended' }
}

/** The lines of each block for these Repos, in the order given. */
export function blockLines(repos: readonly PointerRepo[]): { agents: string[]; gitignore: string[] } {
  return { agents: repos.map(pointerLine), gitignore: repos.flatMap((repo) => (repo.ignore ? [repo.ignore] : [])) }
}

export interface BlockFiles {
  /** A file's text by Workspace-relative path, or null when there is no file. */
  read(path: string): Promise<string | null>
  /** Writes a file by Workspace-relative path, the app's way. */
  write(path: string, text: string): Promise<void>
}

/**
 * Writes the two blocks for the checked Repos, after a Settings change wrote
 * `.project-manager.json`. `repos` null means the file has no `repos` list,
 * and then neither file is written. A file that already says the same is left
 * alone; one that doesn't exist is created only when its block would have a
 * line. Returns what was written, for the Settings view to tell the user.
 */
export async function syncRepoBlocks(repos: readonly PointerRepo[] | null, files: BlockFiles): Promise<GeneratedBlockWrite[]> {
  if (repos === null) return []
  const lines = blockLines(repos)
  const writes: GeneratedBlockWrite[] = []
  for (const [file, markers, wanted] of [
    [AGENTS_FILE, AGENTS_MARKERS, lines.agents],
    [GITIGNORE_FILE, GITIGNORE_MARKERS, lines.gitignore],
  ] as const) {
    const current = await files.read(file)
    if (current === null && wanted.length === 0) continue
    const next = withBlock(current, markers, wanted)
    if (next.text === current) continue
    await files.write(file, next.text)
    writes.push(next.added ? { file, added: next.added } : { file })
  }
  return writes
}
