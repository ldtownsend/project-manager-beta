// The app plugin's MCP server (#46): a stdio server Claude Code starts from the
// plugin's .mcp.json, serving the app's tools. It runs as its own process:
// outside the app, it forwards the Work Item tools to the running app (ADO #573).

import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js'
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js'
import type { z } from 'zod'
import { APP_PLUGIN_NAME } from '../shared/appPlugin'
import type { AppToolDefinition } from './tools/appTool'
import { workItemTools } from './tools/workItemTools'
import { drawCanvasTool } from './tools/drawCanvas'
import { openInAppTool } from './tools/openInApp'

/**
 * The tools this server offers, outside the app only: the Work Item tools,
 * answered by the running app, and the window tools (`open_in_app`,
 * `draw_canvas`), which there can only say the app isn't running. In a Chat,
 * the app serves all of them itself (#47), so Claude sees one of each.
 */
function tools(env: NodeJS.ProcessEnv) {
  if (env.PROJECT_MANAGER_IN_APP === '1') return []
  return [...workItemTools, openInAppTool, drawCanvasTool]
}

function register<Shape extends z.ZodRawShape>(server: McpServer, tool: AppToolDefinition<Shape>) {
  server.registerTool(tool.name, { description: tool.description, inputSchema: tool.input }, (async (args: z.infer<z.ZodObject<Shape>>) => {
    try {
      return { content: [{ type: 'text', text: JSON.stringify(await tool.run(args)) }] }
    } catch (error) {
      return { isError: true, content: [{ type: 'text', text: error instanceof Error ? error.message : String(error) }] }
    }
  }) as never)
}

const server = new McpServer({ name: APP_PLUGIN_NAME, version: '0.1.0' })
for (const tool of tools(process.env)) register(server, tool as AppToolDefinition<z.ZodRawShape>)
await server.connect(new StdioServerTransport())
