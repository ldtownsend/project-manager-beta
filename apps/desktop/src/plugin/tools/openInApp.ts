import { z } from 'zod'
import { APP_TOOLS } from '../../shared/appPlugin'
import { notInApp, type AppToolDefinition } from './appTool'

/** `open_in_app`'s input, the same in the Chat's in-process server and the plugin's. */
export const openInAppInput = {
  path: z
    .string()
    .min(1)
    .optional()
    .describe('The note, Work Item, canvas, PDF or Spreadsheet (.xlsx, .csv): its path in the Workspace (`plans/Launch.md`), or a wiki link target (`Launch`).'),
  workItem: z.number().int().positive().optional().describe('A Work Item, by its ID, instead of a path.'),
  repo: z
    .string()
    .optional()
    .describe(
      "With workItem: the Repo it is in, the name of a repo folder at the top of the Workspace, or \"\" for the Workspace's own work-items/. IDs are per Repo. Left out, the Repo you are running in.",
    ),
  board: z.boolean().optional().describe('true to open the Board instead.'),
  url: z.string().min(1).optional().describe('A web page (http or https URL) to open in a Browser Tab instead.'),
  toSide: z.boolean().optional().describe('Open it beside the tab the user is in, rather than in its place.'),
}

export const OPEN_IN_APP_DESCRIPTION =
  'Show the user something in the Project Manager window: opens a note, Work Item, canvas, PDF or Spreadsheet (.xlsx, .csv) in a tab (or goes to its tab), ' +
  'the Board, or a web page in a Browser Tab. Give exactly one of path, workItem, board and url. Use it when the user would want to see what you are talking about, ' +
  'such as a Work Item you just created. Returns {"opened": <path, "Board" or the URL>}.'

/** `open_in_app` as the plugin's own server offers it, outside the app: it says the app isn't running. */
export const openInAppTool: AppToolDefinition<typeof openInAppInput> = {
  name: APP_TOOLS.openInApp,
  description: OPEN_IN_APP_DESCRIPTION,
  input: openInAppInput,
  run: notInApp(),
}
