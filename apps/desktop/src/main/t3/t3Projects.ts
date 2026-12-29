import { createHash, randomBytes, randomUUID } from 'node:crypto'
import { mkdir, readFile, rename, rm, stat, writeFile } from 'node:fs/promises'
import { basename, dirname, isAbsolute, join, relative, sep } from 'node:path'
import { z } from 'zod'
import type { Repo } from '../../shared/api'
import { AGENT_WORKSPACE_MOUNT, locate, mountAppFolder, realPath, workspaceFolder } from '../fileSystem'
import { findRepos, type RepoOptions } from '../repos'
import type { T3Client } from './t3Client'

/** The Workspace files an Agent Workspace's own are made from. */
export const INSTRUCTION_FILES = ['CLAUDE.md', 'AGENTS.md']

const RECORDS_FILE = 't3-projects.json'
const AGENT_WORKSPACES_FOLDER = 'agent-workspaces'
const REQUEST_TIMEOUT_MS = 15_000

/** Whether this is an Agent Workspace's `CLAUDE.md` or `AGENTS.md`, which the app writes, over whatever is there. */
export async function isGeneratedInstructions(dataDir: string, file: string): Promise<boolean> {
  if (!INSTRUCTION_FILES.some((name) => name.toLowerCase() === basename(file).toLowerCase())) return false
  return (await realPath(dirname(dirname(file)))) === (await realPath(join(dataDir, AGENT_WORKSPACES_FOLDER)))
}

/** The section of an Agent Workspace's instructions that sends the files a user asks for to the Workspace. */
const filesGoIn = (root: string) => `## Where files go

The user’s Workspace folder is \`${root}\`. Save files the user asks for there.
`

/** What the app did in T3 for each Workspace, by its path. Per machine, in the app's data. */
const recordsSchema = z.record(
  z.string(),
  z.object({
    /** The Workspace's Agent Workspace, once it has had a Chat at its root. */
    agentWorkspace: z.string().optional(),
    /** The paths of the tracked folders the app added, by T3 project. One it added none to stays listed, to get them when a Repo is checked again. */
    projects: z.record(z.string(), z.array(z.string())),
  }),
)
type Records = z.infer<typeof recordsSchema>

const trackedFolderSchema = z.object({ path: z.string(), name: z.string() })
const projectSchema = z.object({ id: z.string(), workspaceRoot: z.string(), trackedFolders: z.array(trackedFolderSchema).default([]) })
const shellSnapshotSchema = z.object({ kind: z.literal('snapshot'), snapshot: z.object({ projects: z.array(projectSchema) }) })
type TrackedFolder = z.infer<typeof trackedFolderSchema>
type T3Project = z.infer<typeof projectSchema>
type Client = Pick<T3Client, 'request'>

export interface T3ProjectsOptions {
  /** The app's data folder. */
  dataDir: string
  /** The live connection to T3, made if need be. */
  connection(): Promise<Client>
  /** How Repos are read. */
  repos?: RepoOptions
  /**
   * The app is about to write a file the Workspace's windows may be watching, by these Workspace-relative paths:
   * they aren't to hear of it as a change from outside. Call what it returns once the write has ended.
   */
  writing?(root: string, paths: string[], content: string | Uint8Array): () => void
}

/**
 * The T3 project each Chat runs in (spec §2, ADR 0010): an Agent Workspace for
 * a Chat at the Workspace root, the Repo's own project for one in a Repo. The
 * Workspace and its checked Repos are the project's tracked folders. T3's
 * projects are the user's too, so the app removes only the folders it added,
 * and never a project.
 */
export function createT3Projects({ dataDir, connection, repos: repoOptions, writing }: T3ProjectsOptions) {
  const recordsFile = join(dataDir, RECORDS_FILE)
  let records: Promise<Records> | undefined
  const load = () => (records ??= readFile(recordsFile, 'utf8').then((text) => recordsSchema.parse(JSON.parse(text))).catch((): Records => ({})))
  const save = async () => replaceFile(recordsFile, JSON.stringify(await load(), null, 2))

  /** One change at a time: each reads T3's projects and the records, then writes both. */
  let last: Promise<unknown> = Promise.resolve()
  function inTurn<T>(work: () => Promise<T>): Promise<T> {
    const done = last.then(work)
    last = done.catch(() => {})
    return done
  }

  /** The project's tracked folders as the checked Repos have them now; none for a Chat's folder that is no longer a checked Repo's. */
  async function wantedFolders(root: string, repos: Repo[], agentWorkspace: string | undefined, project: T3Project): Promise<TrackedFolder[]> {
    const own = await realPath(project.workspaceRoot)
    const chatFolders = [...repos.flatMap((repo) => [repo, ...repo.worktrees]).map(({ path }) => locate(root, path)), ...(agentWorkspace ? [agentWorkspace] : [])]
    if (!(await Promise.all(chatFolders.map(realPath))).includes(own)) return []
    const wanted = [{ name: basename(root), path: root }, ...repos.map((repo) => ({ name: repo.name, path: locate(root, repo.path) }))]
    // T3 refuses to track a folder that is or holds the project's own (v0.1.18), so a Repo inside the Workspace goes without the Workspace folder.
    const allowed = await Promise.all(wanted.map(async ({ path }) => !holds(await realPath(path), own)))
    return wanted.filter((_, i) => allowed[i])
  }

  /** Brings the folders the app added to a project in step with the checked Repos, leaving every other alone. */
  async function syncProject(client: Client, root: string, repos: Repo[], project: T3Project): Promise<void> {
    const all = await load()
    const record = all[root]!
    const byRealPath = async <T extends { path: string }>(folders: T[]) => new Map(await Promise.all(folders.map(async (folder) => [await realPath(folder.path), folder] as const)))
    const wanted = await byRealPath(await wantedFolders(root, repos, record.agentWorkspace, project))
    const tracked = await byRealPath(project.trackedFolders)
    const addedBy = async (workspace: Records[string]) => Promise.all((workspace.projects[project.id] ?? []).map(realPath))
    // A folder no longer tracked is no longer the app's: whoever adds it next keeps it.
    const mine = new Set((await addedBy(record)).filter((path) => tracked.has(path)))
    // A Repo checked in two Workspaces has one project, and may owe a folder to both.
    const others = new Set((await Promise.all(Object.entries(all).flatMap(([path, workspace]) => (path === root ? [] : [addedBy(workspace)])))).flat())

    const track: TrackedFolder[] = []
    const untrack: string[] = []
    const added: string[] = []
    for (const [path, folder] of wanted) {
      const there = tracked.get(path)
      if (!there) track.push(folder)
      else if (mine.has(path) && !others.has(path) && there.name !== folder.name) {
        untrack.push(there.path)
        track.push(folder)
      }
      if (!there || mine.has(path) || others.has(path)) added.push(folder.path)
    }
    for (const path of mine) if (!wanted.has(path) && !others.has(path)) untrack.push(tracked.get(path)!.path)

    const remember = async (paths: string[]) => {
      if (JSON.stringify(record.projects[project.id]) === JSON.stringify(paths)) return
      record.projects[project.id] = paths
      await save()
    }
    // Recorded before T3 is told, so a crash between the two can't leave the app's folders looking like the user's.
    await remember([...new Set([...added, ...untrack])])
    // Two updates, so a folder tracked again under a new name is out before it's back in.
    const update = (change: object) => mutate(client, { type: 'project.update', projectId: project.id, ...change })
    if (untrack.length > 0) await update({ untrackFolders: untrack })
    if (track.length > 0) await update({ trackFolders: track })
    await remember(added)
  }

  /** Syncs every project the Workspace's Chats have run in; one that can't be is logged, and tried again next time. */
  async function syncKnown(client: Client, root: string, repos: Repo[], projects: T3Project[], except?: string): Promise<void> {
    const record = (await load())[root]!
    for (const id of Object.keys(record.projects).filter((id) => id !== except)) {
      const project = projects.find((each) => each.id === id)
      if (!project) {
        // Deleted by the user in T3.
        delete record.projects[id]
        await save()
      } else await syncProject(client, root, repos, project).catch((error: unknown) => console.error(`The tracked folders of ${project.workspaceRoot} couldn't be updated:`, error))
    }
  }

  /**
   * Writes the Agent Workspace's `CLAUDE.md`, an import, and its `AGENTS.md`, a copy, since that has no imports.
   * Both go on to say where files go: the Provider's current folder is the Agent Workspace, which the user never sees.
   */
  async function writeInstructions(root: string, agentWorkspace: string): Promise<void> {
    const filesGo = filesGoIn(root)
    /** A path as the windows' watchers know it: through the mount, and from the root too when the app's data is inside the Workspace. */
    async function write(name: string, content: string | Uint8Array): Promise<void> {
      const file = join(agentWorkspace, name)
      if (await holdsContent(file, content)) return
      const [realRoot, realFolder] = await Promise.all([realPath(root), realPath(agentWorkspace)])
      const inRoot = holds(realRoot, realFolder) ? [relative(realRoot, join(realFolder, name)).split(sep).join('/')] : []
      const ended = writing?.(root, [`${AGENT_WORKSPACE_MOUNT}/${name}`, ...inRoot], content)
      try {
        await replaceFile(file, content)
      } finally {
        ended?.()
      }
    }
    // A space ends an import's path unless it's escaped.
    await write('CLAUDE.md', `@${join(root, 'CLAUDE.md').replaceAll(' ', '\\ ')}\n\n${filesGo}`)
    const agents = await readFile(join(root, 'AGENTS.md')).catch((error: NodeJS.ErrnoException) => {
      if (error.code === 'ENOENT') return null
      throw error
    })
    await write('AGENTS.md', agents ? Buffer.concat([agents, Buffer.from(`\n\n${filesGo}`)]) : filesGo)
  }

  return {
    /**
     * The T3 project to run a Chat in, made if there is none: `folder` is the Chat's, Workspace-relative, `''` for the root.
     * Ask before every message: it also catches up with any change of the checked Repos T3 wasn't there for.
     */
    projectFor: (root: string, folder: string): Promise<string> =>
      inTurn(async () => {
        const record = ((await load())[root] ??= { projects: {} })
        let cwd: string
        if (folder === '') {
          // The fake `claude` (`tests/fixtures/fake-claude/sdk.cjs`) knows an Agent Workspace by this folder's name.
          cwd = record.agentWorkspace ??= join(dataDir, AGENT_WORKSPACES_FOLDER, createHash('sha256').update(root).digest('hex').slice(0, 16))
          await writeInstructions(root, cwd)
          mountAppFolder(root, AGENT_WORKSPACE_MOUNT, cwd)
        } else cwd = await workspaceFolder(root, folder)

        const client = await connection()
        const projects = await listProjects(client)
        let project = await projectAt(projects, cwd)
        if (!project) {
          project = { id: randomUUID(), workspaceRoot: cwd, trackedFolders: [] }
          await mutate(client, { type: 'project.create', projectId: project.id, title: basename(folder === '' ? root : folder), workspaceRoot: cwd })
          await streamParagraphs(client, project.id)
        }
        const repos = await findRepos(root, repoOptions)
        await syncProject(client, root, repos, project)
        await syncKnown(client, root, repos, projects, project.id)
        return project.id
      }),

    /** The project `projectFor` gives now, if there is one already: makes and changes nothing. */
    existing: (root: string, folder: string): Promise<string | undefined> =>
      inTurn(async () => {
        const cwd = folder === '' ? (await load())[root]?.agentWorkspace : await workspaceFolder(root, folder)
        return cwd === undefined ? undefined : (await projectAt(await listProjects(await connection()), cwd))?.id
      }),

    /** The Workspace's checked Repos may have changed: updates every project its Chats have run in. Without any, T3 isn't asked. */
    reposChanged: (root: string): Promise<void> =>
      inTurn(async () => {
        const record = (await load())[root]
        if (!record || Object.keys(record.projects).length === 0) return
        const client = await connection()
        await syncKnown(client, root, await findRepos(root, repoOptions), await listProjects(client))
      }),

    /**
     * Lets the Workspace's paths reach the files of its Agent Workspace, if it has one, so that a reply's link to one
     * opens in the app. Call before anything reads a path of a Workspace just opened.
     */
    async mount(root: string): Promise<void> {
      const agentWorkspace = (await load())[root]?.agentWorkspace
      if (agentWorkspace && (await stat(agentWorkspace).then((s) => s.isDirectory(), () => false))) mountAppFolder(root, AGENT_WORKSPACE_MOUNT, agentWorkspace)
    },

    /** The Workspace opened, or its `CLAUDE.md` or `AGENTS.md` changed: rewrites its Agent Workspace's, if it has one. */
    instructionsChanged: (root: string): Promise<void> =>
      inTurn(async () => {
        const agentWorkspace = (await load())[root]?.agentWorkspace
        if (agentWorkspace) await writeInstructions(root, agentWorkspace)
      }),
  }
}

export type T3Projects = ReturnType<typeof createT3Projects>

/**
 * Has replies in a project the app has just made come a paragraph at a time (spec §3), also when the user has T3
 * give them whole. Set this once: what the user chooses for the project later stays, and one they had, or put in
 * the app's place, is never changed. A failure leaves T3's own setting, and doesn't stop the Chat.
 */
async function streamParagraphs(client: Client, projectId: string): Promise<void> {
  const patch = { projectSettingsOverrides: { [projectId]: { responseStreamingMode: 'paragraph' } } }
  await client
    .request('server.updateSettings', { patch }, { signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS) })
    .catch((error: unknown) => console.error('Replies in the new project couldn’t be set to come a paragraph at a time:', error))
}

/** T3's active projects. */
const listProjects = async (client: Client): Promise<T3Project[]> => shellSnapshotSchema.parse(await shellSnapshot(client)).snapshot.projects

/** T3's projects and threads as they are now: the first item of its shell stream, which is then ended. */
export async function shellSnapshot(client: Client): Promise<unknown> {
  const stop = new AbortController()
  return new Promise((resolve, reject) => {
    client
      .request('orchestration.subscribeShell', {}, { onItem: resolve, signal: AbortSignal.any([stop.signal, AbortSignal.timeout(REQUEST_TIMEOUT_MS)]) })
      .then(() => reject(new Error('The server sent no projects')), reject)
  }).finally(() => stop.abort())
}

/** The project whose own folder this is; T3 allows one. */
async function projectAt(projects: T3Project[], folder: string): Promise<T3Project | undefined> {
  const wanted = await realPath(folder)
  const roots = await Promise.all(projects.map((project) => realPath(project.workspaceRoot)))
  return projects.find((project) => project.workspaceRoot === folder) ?? projects[roots.indexOf(wanted)]
}

const mutate = (client: Client, mutation: object) =>
  client.request('projects.mutate', { commandId: randomUUID(), ...mutation }, { signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS) })

/** Whether `inner` is `outer` or inside it. */
function holds(outer: string, inner: string): boolean {
  const inside = relative(outer, inner)
  return !/^\.\.([\\/]|$)/.test(inside) && !isAbsolute(inside)
}

/** Whether the file has exactly this in it already. */
const holdsContent = (file: string, content: string | Uint8Array): Promise<boolean> =>
  readFile(file).then((there) => there.equals(Buffer.from(content)), () => false)

/** Writes a file whole, through a temporary one, so nobody reads half of it. The temporary one is hidden, so nothing shows it. */
async function replaceFile(file: string, content: string | Uint8Array): Promise<void> {
  await mkdir(dirname(file), { recursive: true })
  const temporary = join(dirname(file), `.${basename(file)}.${randomBytes(6).toString('hex')}.tmp`)
  try {
    await writeFile(temporary, content)
    await rename(temporary, file)
  } catch (error) {
    await rm(temporary, { force: true })
    throw error
  }
}
