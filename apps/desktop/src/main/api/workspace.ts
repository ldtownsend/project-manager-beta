import { readFile, stat } from 'node:fs/promises'
import { join } from 'node:path'
import { WORKSPACE_SETTINGS_FILE, type DesktopApi } from '../../shared/api'
import { pathInside } from '../fileSystem'
import { readGitBranch } from '../gitBranch'
import {
  checkedRepoPointers,
  expandPath,
  findRepoCandidates,
  findRepos,
  readBoardSettings,
  readWorkItemsSettings,
  readWorkspaceSettings,
  suggestedRepoName,
  takenRepoNames,
  tildePath,
  withAdoDefaults,
  withFolderAdded,
  withFolderRemoved,
  withRepoAbout,
  withRepoChecked,
  withRepoBoard,
  withRepoWorkItems,
} from '../repos'
import { defaultNewRepoLocation, ghCli, makeNewRepo } from '../newRepo'
import { syncRepoBlocks } from '../repoPointers'
import { buildTree, classify, repoPredicate } from '../workspaceTree'
import { vscodeUrl } from '../vsCode'
import { workspaceFileUrl } from '../workspaceFiles'
import type { ItemContext } from './context'

/** Whether a folder has its own `.git`, a folder or a file (a worktree's or a submodule's). */
const isGitRepo = (folder: string) => stat(join(folder, '.git')).then(() => true, () => false)

export function workspaceApi(context: ItemContext): DesktopApi['workspace'] {
  const { windowId, shared, root } = context
  const github = () => shared.options.github ?? ghCli(shared.options.env ?? process.env)

  /** A root file's text, or null when there is no file. */
  const rootFileText = (file: string) =>
    readFile(join(root(), file), 'utf8').catch((error: NodeJS.ErrnoException) => {
      if (error.code === 'ENOENT') return null
      throw error
    })
  /** Changes `.project-manager.json`, replaced whole, never written in place: Claude, other windows and the tests read it while it changes (Work Item 222). */
  const editSettings = (edit: (text: string | null) => string) => shared.editWorkspaceFile(context, WORKSPACE_SETTINGS_FILE, edit)
  /**
   * Writes `.project-manager.json` the app's way, so the watcher never reports
   * it as an outside change, then rewrites the generated blocks in AGENTS.md
   * and .gitignore to match the checked Repos (Work Item 138). Only a change
   * made here does that: a hand edit to the file moves the checkboxes but writes nothing.
   */
  const writeSettings = async (edit: (text: string | null) => string) => {
    await editSettings(edit)
    return syncRepoBlocks(await checkedRepoPointers(root(), shared.options), {
      read: rootFileText,
      write: async (file, text) => {
        await shared.writeWorkspaceFile(context, file, text)
      },
    })
  }

  return {
    current: async () => shared.windows.get(windowId) ?? null,
    tree: async () => shared.treeOf(root()),
    gitBranch: async () => readGitBranch(root()),
    repos: () => findRepos(root(), shared.options),
    workItemsSettings: () => readWorkItemsSettings(root(), shared.options),
    setAdoDefaults: (defaults) => editSettings((text) => withAdoDefaults(text, defaults)),
    setRepoWorkItems: (repo, config) => editSettings((text) => withRepoWorkItems(text, repo, config)),
    boardSettings: () => readBoardSettings(root(), shared.options),
    setRepoBoard: (repo, change) => editSettings((text) => withRepoBoard(text, repo, change)),
    repoCandidates: () => findRepoCandidates(root(), shared.options),
    checkRepo: async (name, checked) => {
      if (checked && !(await findRepoCandidates(root(), shared.options)).some((c) => c.name === name && !c.missing)) {
        throw new Error(`${name} isn't a folder with its own .git one level below the Workspace, so it can't be a Repo.`)
      }
      return writeSettings((text) => withRepoChecked(text, name, checked))
    },
    describeRepo: (name, about) => writeSettings((text) => withRepoAbout(text, name, about)),
    pickRepoFolder: async () => {
      const picked = await shared.options.pickFolder()
      if (!picked) return null
      const suggestedName = suggestedRepoName(picked)
      const taken = await takenRepoNames(root(), shared.options)
      return { path: tildePath(picked), suggestedName, nameTaken: taken.has(suggestedName), ...((await isGitRepo(picked)) ? {} : { notRepo: true as const }) }
    },
    addRepoFolder: async (path, name) => {
      const workspace = root()
      const clean = name.trim()
      if (!clean || /[/\\]/.test(clean) || clean.startsWith('.')) throw new Error(`"${name}" can't name a Repo: one plain folder name, not starting with a dot.`)
      if ((await takenRepoNames(workspace, shared.options)).has(clean)) throw new Error(`${clean} is already a folder in the Workspace or an added folder. Choose another name.`)
      const folder = expandPath(path, workspace)
      if (!(await isGitRepo(folder))) throw new Error(`${path} has no .git of its own, so it can't be a Repo.`)
      return writeSettings((text) => withFolderAdded(text, clean, path))
    },
    removeRepoFolder: (name) => writeSettings((text) => withFolderRemoved(text, name)),
    newRepoDefaults: async () => {
      const settings = await readWorkspaceSettings(root(), shared.options)
      return { location: defaultNewRepoLocation(root(), settings), github: await github().readiness() }
    },
    pickNewRepoLocation: async () => {
      const picked = await shared.options.pickFolder()
      return picked ? tildePath(picked) : null
    },
    createRepo: async (request) => {
      const workspace = root()
      // A settings file Settings can't change is refused before anything is made.
      withRepoChecked(await rootFileText(WORKSPACE_SETTINGS_FILE), request.name.trim(), true)
      const env = shared.options.env ?? process.env
      const made = await makeNewRepo(workspace, request, { ...shared.options, github: github(), env })
      // One at the root is found there; one elsewhere is an added folder, as Add a folder… makes.
      return writeSettings((text) => withRepoChecked(made.atRoot ? text : withFolderAdded(text, made.name, made.path), made.name, true))
    },
    repoTrees: async () => {
      const workspace = root()
      const settings = await readWorkspaceSettings(workspace, shared.options)
      const repos = await findRepos(workspace, { ...shared.options, settings })
      return Promise.all(
        repos.map(async (repo) => ({ ...repo, tree: await buildTree(workspace, { ...shared.options, settings, from: repo.path }) })),
      )
    },
    readFile: (path) => shared.readWorkspaceFile(root(), path),
    writeFile: (path, text, writeOptions) => shared.writeWorkspaceFile(context, path, text, writeOptions?.onlyIfExists),
    readText: (path) => shared.readText(root(), path),
    readBytes: (path) => shared.readTabBytes(root(), path),
    writeBytes: (path, bytes, writeOptions) =>
      writeOptions && 'newFile' in writeOptions
        ? shared.writeNewWorkspaceFile(context, path, bytes)
        : shared.writeWorkspaceFile(context, path, bytes, writeOptions?.onlyIfExists),
    openInVSCode: async (path) => {
      const full = pathInside(root(), path)
      await shared.options.openExternal?.(vscodeUrl(full))
    },
    openPath: async (path) => {
      const full = pathInside(root(), path)
      await shared.options.openPath?.(full)
    },
    move: (from, to) => shared.moveWorkspaceFile(context, from, to),
    delete: (path) => shared.deleteWorkspaceFile(context, path),
    create: async (folder, name, kind) => {
      const path = await shared.createInWorkspace(context, folder, name, kind)
      return { path, kind: kind === 'folder' ? null : classify(path, await repoPredicate(root(), shared.options)) }
    },
    copy: async (from, folder) => ({ path: await shared.copyInWorkspace(context, from, folder) }),
    reveal: async (path) => shared.options.showInFolder?.(path === '' ? root() : pathInside(root(), path)),
    launchVSCode: async (path) => shared.options.launchVSCode?.(path === '' ? root() : pathInside(root(), path)),
    copyPath: async (path) => shared.options.copyText?.(path === '' ? root() : pathInside(root(), path)),
    fileUrl: async (path) => {
      const full = pathInside(root(), path)
      const isFile = await stat(full).then((s) => s.isFile(), () => false)
      return isFile ? workspaceFileUrl(shared.fileTokens.get(windowId)!, path) : null
    },
  }
}
