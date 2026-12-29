// The Work Item tools (ADO #573) as the running app answers them: a Chat's
// calls in-process, and the plugin's own server's calls, from a `claude`
// outside the app, over a private local socket. Either way a call reaches the
// window's store, so the app's checks, IDs and change events apply; nothing
// but the app opens the database.

import { randomUUID } from 'node:crypto'
import { mkdtempSync, rmSync, writeFileSync, readFileSync } from 'node:fs'
import { createServer, type Server } from 'node:net'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { z } from 'zod'
import { APP_TOOLS, WORK_ITEM_TOOLS, type WorkItemTool } from '../shared/appPlugin'
import { newWorkItemText, type WorkItem } from '../shared/workItems'
import { WORK_ITEM_TOOL_SPECS } from '../shared/workItemTools'
import type { ItemStore } from './sqliteWorkItems'

/** What `list_work_items` gives for each Work Item: enough to choose one, without its sections. */
function summary(item: WorkItem) {
  const { id, type, title, state, done, queue, parent, rank, priority, due, scheduled, tags, path } = item
  return { id, type, title, state, done, queue, parent, rank, priority, due, scheduled, tags, path }
}

/** A Work Item as `get_work_item` gives it: every field, the sections by name. */
function details(item: WorkItem) {
  const { uid: _uid, bodyFormat: _format, ...rest } = item
  return rest
}

function refuseAdo(store: ItemStore, repo: string) {
  const config = store.config(repo)
  if (config.backend === 'local') return
  // `az boards work-item show` takes no `--project`: a Work Item's ID is the organization's own.
  const where = config.org ? `--org ${config.org}` : ''
  throw new Error(
    `${repo || 'The home repo'} keeps its Work Items in Azure DevOps${config.areaPath ? ` (area path ${config.areaPath})` : ''}. ` +
      `Use az boards for them instead, for example az boards work-item show --id <id> ${where}.`.trimEnd(),
  )
}

/**
 * Runs one Work Item tool against `store`. `repo` left out means `defaultRepo`,
 * the Repo the caller runs in, worked out only then: it throws when the caller
 * is in no Repo. Only a Local Repo's Work Items are served, but for
 * `link_calendar_event`, which an Azure DevOps Repo's take too.
 */
export function runWorkItemTool(store: ItemStore, tool: WorkItemTool, args: unknown, defaultRepo: string | (() => string) = ''): unknown {
  if (!WORK_ITEM_TOOLS.includes(tool)) throw new Error(`${String(tool)} isn't one of the app's Work Item tools.`)
  const input = z.strictObject(WORK_ITEM_TOOL_SPECS[tool].input).parse(args ?? {}) as Record<string, unknown> & { repo?: string; id?: number }
  const repo = input.repo ?? (typeof defaultRepo === 'function' ? defaultRepo() : defaultRepo)
  if (!store.repos.includes(repo)) throw new Error(`${repo} is not a Repo in this Workspace.`)
  // A calendar link is this machine's own (the sidecar), never sent to Azure DevOps, so az boards can't set it.
  if (tool !== APP_TOOLS.linkCalendarEvent) refuseAdo(store, repo)

  if (tool === APP_TOOLS.listWorkItems) return store.listRepo(repo).map(summary)
  if (tool === APP_TOOLS.createWorkItem) {
    const { description, acceptanceCriteria, reproSteps, repo: _repo, ...fields } = z.strictObject(WORK_ITEM_TOOL_SPECS[tool].input).parse(args)
    if (reproSteps !== undefined && fields.type !== 'Bug') throw new Error('Only a Bug has Repro Steps.')
    return store.create({ ...fields, repo, sections: { description, acceptanceCriteria, reproSteps } })
  }

  const item = store.get(repo, input.id!)
  if (!item) throw new Error(repo ? `There is no Work Item #${input.id} in ${repo}.` : `There is no Work Item #${input.id}.`)
  if (tool === APP_TOOLS.getWorkItem) return details(item)

  if (tool === APP_TOOLS.linkCalendarEvent) {
    const { event } = z.strictObject(WORK_ITEM_TOOL_SPECS[tool].input).parse(args)
    const result = store.patch(item.path, { calendar: event ?? undefined })
    if (result.status === 'rejected') throw new Error(result.problems.join(' '))
    if (result.status !== 'saved') throw new Error(`#${item.id} is gone.`)
    return { id: item.id, path: result.path }
  }
  const { repo: _repo, id: _id, description, acceptanceCriteria, reproSteps, ...fields } = z.strictObject(WORK_ITEM_TOOL_SPECS[tool].input).parse(args)
  if (reproSteps !== undefined && item.type !== 'Bug') throw new Error('Only a Bug has Repro Steps.')
  const next: WorkItem = { ...item, sections: { ...item.sections } }
  for (const [key, value] of Object.entries(fields)) if (value !== undefined) Object.assign(next, { [key]: value ?? undefined })
  if (description !== undefined) next.sections.description = description
  if (acceptanceCriteria !== undefined) next.sections.acceptanceCriteria = acceptanceCriteria
  if (reproSteps !== undefined) next.sections.reproSteps = reproSteps
  const result = store.save(item.path, newWorkItemText(next, next.sections))
  if (result.status === 'rejected') throw new Error(result.problems.join(' '))
  if (result.status !== 'saved') throw new Error(`#${item.id} is gone.`)
  return { id: item.id, path: result.path }
}

/** The file in `userData` that tells the plugin's server where the running app answers, and the token to give. */
export const WORK_ITEM_TOOLS_ENDPOINT_FILE = 'work-item-tools.json'

/** What the plugin's server sends: its Workspace (or a Repo folder in one), the tool, and its arguments. */
export interface WorkItemToolRequest {
  token: string
  /** The folder `claude` runs in, absolute: a Workspace the app has open, or a Repo of one. */
  folder: string
  tool: WorkItemTool
  args: unknown
}

export type WorkItemToolReply = { value: unknown } | { error: string }

/** Requests bigger than this are dropped: no tool call needs anywhere near it. */
const MAX_REQUEST = 4_000_000

/**
 * Listens for the plugin's Work Item tool calls on a socket only this user can
 * reach (a pipe on Windows), writing where it is and a fresh token to
 * `userData`. `answer` runs one call for the folder it came from.
 */
export function serveWorkItemTools(userDataDir: string, answer: (folder: string, tool: WorkItemTool, args: unknown) => Promise<unknown>) {
  const token = randomUUID()
  const dir = process.platform === 'win32' ? null : mkdtempSync(join(tmpdir(), 'pm-tools-'))
  const path = dir ? join(dir, 's') : `\\\\.\\pipe\\project-manager-${randomUUID()}`
  const endpoint = join(userDataDir, WORK_ITEM_TOOLS_ENDPOINT_FILE)
  const server: Server = createServer({ allowHalfOpen: true }, (socket) => {
    socket.setEncoding('utf8')
    socket.setTimeout(30_000, () => socket.destroy())
    socket.on('error', () => socket.destroy())
    let input = ''
    socket.on('data', (part: string) => {
      input += part
      if (input.length > MAX_REQUEST) socket.destroy()
    })
    socket.on('end', () => {
      void (async (): Promise<WorkItemToolReply> => {
        try {
          const request = JSON.parse(input) as Partial<WorkItemToolRequest>
          if (request.token !== token) throw new Error('This isn’t the running app’s session: start claude again.')
          if (typeof request.folder !== 'string' || typeof request.tool !== 'string') throw new Error('A malformed request.')
          return { value: await answer(request.folder, request.tool, request.args) }
        } catch (error) {
          return { error: error instanceof Error ? error.message : String(error) }
        }
      })().then((reply) => socket.end(JSON.stringify(reply)))
    })
  })
  server.on('error', (error) => console.error('The Work Item tools are unavailable outside the app:', error))
  server.listen(path, () => {
    writeFileSync(endpoint, JSON.stringify({ path, token }), { mode: 0o600 })
  })
  server.unref()
  return {
    close() {
      // Another instance of the app may have taken the file over since.
      try {
        if (JSON.parse(readFileSync(endpoint, 'utf8')).token === token) rmSync(endpoint, { force: true })
      } catch {
        // Never written, or gone already.
      }
      server.close()
      if (dir) rmSync(dir, { recursive: true, force: true })
    },
  }
}
