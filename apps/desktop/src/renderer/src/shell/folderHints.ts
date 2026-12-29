/** The hint for a file at the Workspace's top level, beside one of the same name in a folder. */
export const TOP_LEVEL = 'top level'

/**
 * A folder to show beside each file whose name, as `title` gives it, is also
 * another listed file's (Work Item 223): two READMEs in Recent read the same
 * otherwise. Like VS Code's tabs, the hint is the fewest trailing folders that
 * tell the files of one name apart, `galton` or `galton/docs`; a file at the
 * top level is `top level`. Files whose name nobody else has get no hint.
 */
export function folderHints(paths: readonly string[], title: (path: string) => string): Map<string, string> {
  const byName = new Map<string, { path: string; folders: string[] }[]>()
  for (const path of new Set(paths)) {
    const name = title(path)
    byName.set(name, [...(byName.get(name) ?? []), { path, folders: path.split('/').slice(0, -1) }])
  }
  const hintAt = (folders: string[], depth: number) => (folders.length === 0 ? TOP_LEVEL : folders.slice(-depth).join('/'))
  const hints = new Map<string, string>()
  for (const group of byName.values()) {
    if (group.length < 2) continue
    const deepest = Math.max(...group.map(({ folders }) => folders.length))
    let depth = 1
    while (depth < deepest && new Set(group.map(({ folders }) => hintAt(folders, depth))).size < group.length) depth++
    for (const { path, folders } of group) hints.set(path, hintAt(folders, depth))
  }
  return hints
}
