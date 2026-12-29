import { readFile, stat } from 'node:fs/promises'
import { dirname, isAbsolute, join, resolve } from 'node:path'

/**
 * The checked-out branch of the repo containing `folder`, read straight from
 * `.git/HEAD` so the app needs no git binary. Null when there's no repo.
 */
export async function readGitBranch(folder: string): Promise<string | null> {
  const gitDir = await findGitDir(folder)
  if (!gitDir) return null
  return branchOfHead(await readFile(join(gitDir, 'HEAD'), 'utf8').catch(() => ''))
}

/** The branch a `HEAD` file's text names, or a short commit id when detached; null for anything else. */
export function branchOfHead(text: string): string | null {
  const head = text.trim()
  const ref = /^ref: refs\/heads\/(.+)$/.exec(head)
  if (ref) return ref[1]!
  return /^[0-9a-f]{40,64}$/.test(head) ? head.slice(0, 7) : null
}

/** The git dir a `.git` file's text (`gitdir: …`) points at, resolved from the folder holding it; null if it names none. */
export function gitDirOfFile(text: string, folder: string): string | null {
  const match = /^gitdir:\s*(.+)$/m.exec(text)
  if (!match) return null
  const target = match[1]!.trim()
  return isAbsolute(target) ? target : resolve(folder, target)
}

async function findGitDir(start: string): Promise<string | null> {
  for (let dir = resolve(start); ; dir = dirname(dir)) {
    const candidate = join(dir, '.git')
    const info = await stat(candidate).catch(() => null)
    if (info?.isDirectory()) return candidate
    if (info?.isFile()) {
      // A worktree or submodule: `.git` is a file pointing at the real git dir.
      const gitDir = gitDirOfFile(await readFile(candidate, 'utf8').catch(() => ''), dir)
      if (gitDir) return gitDir
    }
    if (dirname(dir) === dir) return null
  }
}
