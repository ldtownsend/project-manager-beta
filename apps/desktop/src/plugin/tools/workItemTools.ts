// The Work Item tools as the plugin's own server offers them, to a `claude`
// started outside the app (a Terminal, say) with the plugin loaded: each call
// goes to the running app, which answers it from its store (ADO #573). The
// plugin never opens the database. In the app, the Chat serves them itself.

import { readFile } from 'node:fs/promises'
import { connect } from 'node:net'
import { join } from 'node:path'
import { WORK_ITEM_TOOLS, type WorkItemTool } from '../../shared/appPlugin'
import { WORK_ITEM_TOOL_SPECS } from '../../shared/workItemTools'
import { WORK_ITEM_TOOLS_ENDPOINT_FILE, type WorkItemToolReply, type WorkItemToolRequest } from '../../main/workItemTools'
import { userDataDir, workspaceRoot } from '../pluginProcess'
import type { AppToolDefinition } from './appTool'

export const APP_NOT_OPEN =
  'Project Manager isn’t running, so its Work Items can’t be reached. Ask the user to open this Workspace in Project Manager, then try again.'

/** Where the running app answers, from its `userData`; null when it isn't running. */
async function endpoint(): Promise<{ path: string; token: string } | null> {
  try {
    return JSON.parse(await readFile(join(userDataDir(), WORK_ITEM_TOOLS_ENDPOINT_FILE), 'utf8')) as { path: string; token: string }
  } catch {
    return null
  }
}

async function call(tool: WorkItemTool, args: unknown): Promise<unknown> {
  const found = await endpoint()
  if (!found) throw new Error(APP_NOT_OPEN)
  const request: WorkItemToolRequest = { token: found.token, folder: await workspaceRoot(), tool, args }
  const reply = await new Promise<WorkItemToolReply>((resolve, reject) => {
    const socket = connect(found.path)
    let text = ''
    socket.setEncoding('utf8')
    socket.setTimeout(30_000, () => socket.destroy(new Error('Project Manager didn’t answer.')))
    // A file left by an app that has quit names a socket nobody listens on.
    socket.on('error', (error: NodeJS.ErrnoException) =>
      reject(['ENOENT', 'ECONNREFUSED'].includes(error.code ?? '') ? new Error(APP_NOT_OPEN) : error),
    )
    socket.on('data', (part: string) => {
      text += part
    })
    socket.on('end', () => {
      try {
        resolve(JSON.parse(text) as WorkItemToolReply)
      } catch {
        reject(new Error('Project Manager answered with something other than JSON.'))
      }
    })
    socket.end(JSON.stringify(request))
  })
  if ('error' in reply) throw new Error(reply.error)
  return reply.value
}

export const workItemTools: AppToolDefinition<never>[] = WORK_ITEM_TOOLS.map((name) => ({
  name,
  description: WORK_ITEM_TOOL_SPECS[name].description,
  input: WORK_ITEM_TOOL_SPECS[name].input as never,
  run: (args: unknown) => call(name, args),
}))
