import type { z } from 'zod'
import { DRAW_CANVAS_DESCRIPTION, drawCanvasInput } from '../plugin/tools/drawCanvas'
import { OPEN_IN_APP_DESCRIPTION, openInAppInput } from '../plugin/tools/openInApp'
import { APP_TOOLS, type AppTool } from '../shared/appPlugin'
import { WORK_ITEM_TOOL_SPECS } from '../shared/workItemTools'

/**
 * The app's tools as the T3 relay offers them, with the names, descriptions and inputs the Agent SDK Chat
 * and the plugin's server give them: the Work Item tools (ADO #573), which refuse an Azure DevOps Repo's
 * Work Items but for `link_calendar_event`, and the window tools. The app checks a call against the same inputs.
 */
export const RELAY_TOOLS: Record<AppTool, { description: string; input: z.ZodRawShape }> = {
  [APP_TOOLS.listWorkItems]: WORK_ITEM_TOOL_SPECS[APP_TOOLS.listWorkItems],
  [APP_TOOLS.getWorkItem]: WORK_ITEM_TOOL_SPECS[APP_TOOLS.getWorkItem],
  [APP_TOOLS.createWorkItem]: WORK_ITEM_TOOL_SPECS[APP_TOOLS.createWorkItem],
  [APP_TOOLS.updateWorkItem]: WORK_ITEM_TOOL_SPECS[APP_TOOLS.updateWorkItem],
  [APP_TOOLS.linkCalendarEvent]: WORK_ITEM_TOOL_SPECS[APP_TOOLS.linkCalendarEvent],
  [APP_TOOLS.openInApp]: { description: OPEN_IN_APP_DESCRIPTION, input: openInAppInput },
  [APP_TOOLS.drawCanvas]: { description: DRAW_CANVAS_DESCRIPTION, input: drawCanvasInput },
}
